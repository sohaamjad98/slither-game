// Network impairment relay (Role 5).
//
// Why it exists: goal G3 is to measure the game on a bad network. Linux has
// `tc netem` for this, but it needs root and does not exist on macOS or
// Windows, where the team develops. This relay does the same job in plain
// Node.js: clients connect to the relay instead of the server, and every
// packet passing through can be delayed, jittered or dropped. The server and
// client are not changed at all; in normal play the relay is not used.
//
//   client --TCP--> relay.tcpPort --TCP--> server.tcpPort
//   client --UDP--> relay.udpPort --UDP--> server.udpPort  (one upstream socket per client)
//
// How the UDP path is redirected: the server's WELCOME tells the client which
// UDP port to use. The relay parses the server-to-client TCP stream, and in
// WELCOME only it replaces `udpPort` with its own UDP port. Every other byte
// is forwarded unchanged.
//
// Impairment model, applied separately to each direction:
//   delay = latency + uniform(-jitter, +jitter), never below 0  (one way, ms)
//   UDP:  each datagram is dropped with probability `loss`, otherwise sent
//         after `delay`. Datagrams are independent, so jitter reorders them,
//         exactly what the protocol's sequence numbers must cope with.
//   TCP:  TCP never loses or reorders data from the application's view: the
//         kernel retransmits. So a "lost" TCP chunk is not dropped; it is held
//         for an extra retransmission timeout (`tcpRto`, default 200 ms, the
//         Linux minimum RTO), and chunks are released strictly in order. A
//         delayed chunk therefore also delays everything behind it, which is
//         TCP's head-of-line blocking.
//
// All randomness comes from a seeded generator, so a run can be repeated.

import net from "node:net";
import dgram from "node:dgram";
import { performance } from "node:perf_hooks";
import { decode, encode, frameBytes } from "../../common/protocol/index.js";
import { createRandom } from "../bots/bot.js";

// A client's UDP mapping is dropped after this much silence, so a relay
// that runs for a long experiment does not keep sockets for vanished clients.
const UDP_IDLE_MS = 30_000;

export class ImpairmentRelay {

    constructor(options = {}) {
        this.options = {
            host: "127.0.0.1",          // where the relay listens
            tcpPort: 0,                 // 0 = any free port
            udpPort: 0,
            serverHost: "127.0.0.1",
            serverTcpPort: 4000,
            seed: 1,
            ...options
        };
        this.random = createRandom(this.options.seed);
        this.conditions = { latency: 0, jitter: 0, loss: 0, tcpRto: 200 };
        this.setConditions(options);

        this.serverUdpPort = null;      // learned from the first WELCOME
        this.udpClients = new Map();    // "address:port" -> { upstream, address, port, lastSeen }
        this.connections = new Set();   // [clientSocket, serverSocket] pairs
        this.timers = new Set();        // pending delayed sends, cleared on stop
        this.resetStats();
    }

    resetStats() {
        this.stats = {
            udpUp: 0, udpUpDropped: 0,       // client -> server datagrams
            udpDown: 0, udpDownDropped: 0,   // server -> client datagrams
            tcpUpBytes: 0, tcpDownBytes: 0,
            tcpChunksDelayedAsLost: 0
        };
    }

    // Can be changed while clients are connected, so one experiment can step
    // through several conditions without reconnecting.
    setConditions({ latency, jitter, loss, tcpRto } = {}) {
        const c = this.conditions;
        if (latency !== undefined) c.latency = checkRange("latency", latency, 0, 10_000);
        if (jitter !== undefined) c.jitter = checkRange("jitter", jitter, 0, 10_000);
        if (loss !== undefined) c.loss = checkRange("loss", loss, 0, 1);
        if (tcpRto !== undefined) c.tcpRto = checkRange("tcpRto", tcpRto, 0, 60_000);
    }

    delay() {
        const { latency, jitter } = this.conditions;
        return Math.max(0, latency + (this.random() * 2 - 1) * jitter);
    }

    lost() {
        return this.conditions.loss > 0 && this.random() < this.conditions.loss;
    }

    // setTimeout that stop() can cancel. A zero delay still goes through the
    // timer queue so that ordering is the same with and without impairment.
    later(ms, action) {
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            action();
        }, ms);
        this.timers.add(timer);
    }

    async start() {
        const { host, tcpPort, udpPort } = this.options;

        this.udp = dgram.createSocket("udp4");
        this.udp.on("message", (data, remote) => this.fromClientUdp(data, remote));
        this.udp.on("error", error => console.error("relay UDP error:", error.message));
        await new Promise(resolve => this.udp.bind(udpPort, host, resolve));

        this.tcp = net.createServer(socket => this.fromClientTcp(socket));
        await new Promise((resolve, reject) => {
            this.tcp.once("error", reject);
            this.tcp.listen(tcpPort, host, resolve);
        });

        this.sweeper = setInterval(() => this.sweepUdp(), UDP_IDLE_MS / 2);
    }

    get tcpPort() { return this.tcp.address().port; }
    get udpPort() { return this.udp.address().port; }

    async stop() {
        clearInterval(this.sweeper);
        for (const timer of this.timers) clearTimeout(timer);
        this.timers.clear();
        for (const [client, server] of this.connections) {
            client.destroy();
            server.destroy();
        }
        for (const mapping of this.udpClients.values()) mapping.upstream.close();
        this.udpClients.clear();
        await new Promise(resolve => this.tcp.close(resolve));
        await new Promise(resolve => this.udp.close(resolve));
    }

    // ---- TCP ---------------------------------------------------------------

    fromClientTcp(client) {
        const { serverHost, serverTcpPort } = this.options;
        const server = net.createConnection({ host: serverHost, port: serverTcpPort });
        client.setNoDelay(true);
        server.setNoDelay(true);
        const pair = [client, server];
        this.connections.add(pair);

        const up = this.orderedPipe(server, bytes => { this.stats.tcpUpBytes += bytes; });
        const down = this.orderedPipe(client, bytes => { this.stats.tcpDownBytes += bytes; });

        client.on("data", chunk => up.send(chunk));
        server.on("data", this.welcomeRewriter(chunk => down.send(chunk)));

        // A close on one side is passed on after the data queued before it,
        // so a JOIN_ERROR or LEAVE is not cut off by its own close.
        const closeBoth = () => {
            up.end();
            down.end();
            this.connections.delete(pair);
        };
        client.on("end", () => up.end());
        server.on("end", () => down.end());
        client.on("close", closeBoth);
        server.on("close", closeBoth);
        client.on("error", () => {});   // close follows
        server.on("error", () => client.destroy());
    }

    // Delivers chunks to `target` after the impairment delay, never out of
    // order: each chunk waits for the one before it (head-of-line blocking).
    //
    // An explicit FIFO is needed: separate setTimeout calls that expire in the
    // same millisecond are not guaranteed to fire in the order they were made
    // (Node keeps one timer list per duration), which reordered the stream.
    orderedPipe(target, count) {
        const queue = [];          // { at, action }, `at` never decreases
        let releaseAt = 0;
        let ended = false;
        let armed = false;

        const drain = () => {
            armed = false;
            const now = performance.now();
            while (queue.length && queue[0].at <= now) queue.shift().action();
            arm();
        };
        const arm = () => {
            if (armed || !queue.length) return;
            armed = true;
            this.later(Math.max(0, queue[0].at - performance.now()), drain);
        };
        const schedule = action => {
            let delay = this.delay();
            if (this.lost()) {
                delay += this.conditions.tcpRto;
                this.stats.tcpChunksDelayedAsLost++;
            }
            releaseAt = Math.max(releaseAt, performance.now() + delay);
            queue.push({ at: releaseAt, action });
            arm();
        };
        return {
            send: chunk => schedule(() => {
                if (target.destroyed || target.writableEnded) return;
                count(chunk.length);
                target.write(chunk);
            }),
            end: () => {
                if (ended) return;
                ended = true;
                schedule(() => target.end());
            }
        };
    }

    // Splits the server's TCP stream into [length u16][message] frames, and
    // rewrites the UDP port in WELCOME. Other frames pass through as raw bytes.
    welcomeRewriter(forward) {
        let pending = Buffer.alloc(0);
        return chunk => {
            pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
            const out = [];
            while (pending.length >= 2) {
                const length = pending.readUInt16BE(0);
                if (pending.length < 2 + length) break;
                const payload = pending.subarray(2, 2 + length);
                pending = pending.subarray(2 + length);
                const message = decode(payload);
                if (message?.type === "welcome") {
                    this.serverUdpPort = message.udpPort;
                    out.push(frameBytes(encode({ ...message, udpPort: this.udpPort })));
                } else {
                    out.push(Buffer.concat([lengthPrefix(length), payload]));
                }
            }
            if (out.length) forward(Buffer.concat(out));
        };
    }

    // ---- UDP ---------------------------------------------------------------

    fromClientUdp(data, remote) {
        const key = `${remote.address}:${remote.port}`;
        let mapping = this.udpClients.get(key);
        if (!mapping) {
            // One upstream socket per client, so the server sees a distinct
            // address per player and its replies can be routed back.
            const upstream = dgram.createSocket("udp4");
            mapping = { upstream, address: remote.address, port: remote.port, lastSeen: 0 };
            upstream.on("message", reply => this.fromServerUdp(reply, mapping));
            upstream.on("error", () => {});
            upstream.bind(0, this.options.host);
            this.udpClients.set(key, mapping);
        }
        mapping.lastSeen = Date.now();
        if (this.serverUdpPort === null) return;   // no WELCOME seen yet: nowhere to send

        if (this.lost()) {
            this.stats.udpUpDropped++;
            return;
        }
        this.later(this.delay(), () => {
            this.stats.udpUp++;
            mapping.upstream.send(data, this.serverUdpPort, this.options.serverHost, () => {});
        });
    }

    fromServerUdp(data, mapping) {
        if (this.lost()) {
            this.stats.udpDownDropped++;
            return;
        }
        this.later(this.delay(), () => {
            this.stats.udpDown++;
            this.udp.send(data, mapping.port, mapping.address, () => {});
        });
    }

    sweepUdp() {
        const cutoff = Date.now() - UDP_IDLE_MS;
        for (const [key, mapping] of this.udpClients) {
            if (mapping.lastSeen < cutoff) {
                mapping.upstream.close();
                this.udpClients.delete(key);
            }
        }
    }
}

function lengthPrefix(length) {
    const prefix = Buffer.allocUnsafe(2);
    prefix.writeUInt16BE(length, 0);
    return prefix;
}

function checkRange(name, value, min, max) {
    if (!Number.isFinite(value) || value < min || value > max) {
        throw new RangeError(`${name} must be between ${min} and ${max}`);
    }
    return value;
}
