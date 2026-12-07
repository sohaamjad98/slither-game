
// networking & session layer: turns clients packets into the simulation's input queue, and turns world state into per-player snapshots
// tcp: carries reliable messages (join, welcome, death, ping, leave)
// udp: carries inputs and snapshots, where a late packet is worthless because a newer one replaces it.
// byte layouts and framing come from the shared protocol library (common/protocol, spec in PROTOCOL.md).

import net from "node:net";
import dgram from "node:dgram";
import { randomBytes } from "node:crypto";
import { Simulation } from "../sim/simulation.js";
import {
    encode, decode, frame, createFrameReader, SequenceWindow, PROTOCOL_VERSION
} from "../../common/protocol/index.js";
import { RateLimiter } from "./rateLimiter.js";
import { filterState } from "./interest.js";

const MAX_INPUT_BYTES = 512;
const MAX_NAME_LENGTH = 16;

// names are shown to everyone, so keep only printable ASCII (what the client font can draw)
function cleanName(name) {
    return String(name ?? "")
        .replace(/[^\x20-\x7e]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_NAME_LENGTH);
}

export class GameServer {

    constructor(options = {}) {

        this.options = {
            host: "0.0.0.0",        // every interface, so other machines can join
            tcpPort: 4000,
            udpPort: 4001,
            maxPlayers: 32,         // the 33rd JOIN gets JOIN_ERROR server_full
            snapshotRate: 20,       // per player per second; the client interpolates between them
            viewRadius: 600,        // interest management: only things this close to a player's head are sent
            timeoutMs: 5000,        // silence longer than this means the client is gone
            // Inputs per second allowed per player (token bucket). A client
            // sends 30/s; 90/s with a burst of 30 leaves room for packets that
            // arrive bunched after network delay, but stops a flood.
            inputRate: 90,
            inputBurst: 30,
            ...options
        };

        this.simulation = options.simulation ?? new Simulation();
        this.sessions = new Map();   // playerId -> session
        this.tokens = new Map();     // UDP token -> session
        this.sockets = new Set();    // all TCP sockets, joined or not
        this.nextPlayerId = 1;
        this.snapshotCredit = 0;
        this.pendingDeaths = new Set();

        // Metrics hooks: running totals that the evaluation tools read
        // (tools/eval). They are only counted here, never acted on, so
        // measuring the server does not change how it behaves.
        this.stats = {
            snapshotsSent: 0,
            snapshotBytes: 0,
            largestSnapshot: 0,
            inputsAccepted: 0,
            inputsRejected: 0,
            inputsRateLimited: 0,
            inputsLost: 0,      // gaps in input sequence numbers (UDP loss estimate)
            timeouts: 0
        };
    }

    async start() {

        const { host, tcpPort, udpPort, timeoutMs } = this.options;

        this.udp = dgram.createSocket("udp4");
        this.udp.on("message", (data, remote) => this.handleDatagram(data, remote));
        await new Promise((resolve, reject) => {
            this.udp.once("error", reject);
            this.udp.bind(udpPort, host, () => {
                this.udp.off("error", reject);
                resolve();
            });
        });
        this.udp.on("error", error => console.error("UDP error:", error.message));

        this.tcp = net.createServer(socket => this.handleConnection(socket));
        await new Promise((resolve, reject) => {
            this.tcp.once("error", reject);
            this.tcp.listen(tcpPort, host, resolve);
        });

        this.simulation.setStateUpdateHandler(state => this.handleTick(state));
        this.simulation.start();

        // silence is the only reliable sign of a vanished client
        this.reaper = setInterval(() => this.reapIdle(), Math.min(1000, timeoutMs / 2));
    }

    get tcpPort() { return this.tcp.address().port; }
    get udpPort() { return this.udp.address().port; }

    async stop() {

        clearInterval(this.reaper);
        this.simulation.stop();

        for (const session of [...this.sessions.values()]) {
            this.removeSession(session);
        }
        for (const socket of this.sockets) {
            socket.destroy();
        }

        await new Promise(resolve => this.tcp.close(resolve));
        await new Promise(resolve => this.udp.close(resolve));
    }

    handleConnection(socket) {

        let session = null;
        const limiter = new RateLimiter(20, 40);
        this.sockets.add(socket);
        socket.setNoDelay(true);

        // A connection that never joins is not held open forever!
        const joinDeadline = setTimeout(() => {
            if (!session) socket.destroy();
        }, this.options.timeoutMs);

        const read = createFrameReader(message => {
            if (socket.destroyed || socket.writableEnded) return;
            if (!limiter.allow()) {
                socket.destroy();
                return;
            }

            if (!session) {
                if (message.type === "join") session = this.join(socket, message.version, message.name);
                return;
            }
            session.lastSeen = Date.now();

            if (message.type === "ping") {
                // Echo the client's timestamp so it can compute RTT.
                socket.write(frame({ type: "pong", time: message.time }));
            } else if (message.type === "leave") {
                this.removeSession(session);
                socket.end();
            }

        }, () => socket.destroy());

        socket.on("data", read);
        socket.on("error", () => {});   // close always follows
        socket.on("close", () => {
            clearTimeout(joinDeadline);
            this.sockets.delete(socket);
            if (session) this.removeSession(session);
        });
    }

    // Returns the new session, or null after telling the client why it was refused.
    join(socket, version, name) {

        const refuse = reason => {
            socket.end(frame({ type: "join_error", reason }));
            return null;
        };

        // the JOIN layout never changes between versions, so an old client can always be told why
        if (version !== PROTOCOL_VERSION) {
            return refuse("bad_version");
        }

        if (this.sessions.size >= this.options.maxPlayers) {
            return refuse("server_full");
        }

        // the ids are never reused, so a stale packet cannot hit a new player!
        const id = `player${this.nextPlayerId++}`;
        if (!this.simulation.addPlayer(id)) {
            return refuse("no_spawn_space");
        }

        const session = {
            id,
            socket,
            // secret token for UDP packets, so a random packet cannot control another player
            token: randomBytes(8).toString("hex"),
            name: cleanName(name),
            address: null,
            lastSeen: Date.now(),
            limiter: new RateLimiter(this.options.inputRate, this.options.inputBurst),
            inputSeq: new SequenceWindow(),   // drops stale/duplicate inputs, counts lost ones
            snapshotSeq: 0,                   // consecutive per client, so the client can count loss
            center: null
        };
        this.sessions.set(id, session);
        this.tokens.set(session.token, session);

        const state = this.simulation.getState();
        socket.write(frame({
            type: "welcome",
            playerId: id,
            token: session.token,
            udpPort: this.udpPort,
            tickRate: this.simulation.tickRate,
            snapshotRate: this.options.snapshotRate,
            width: state.width,
            height: state.height
        }));
        return session;
    }

    // call twice (leave, then socket close).
    removeSession(session) {
        if (!this.sessions.delete(session.id)) return;
        this.tokens.delete(session.token);
        this.simulation.removePlayer(session.id);
    }

    handleDatagram(data, remote) {
        // size check!!! this comes first so junk is never parsed.
        if (data.length > MAX_INPUT_BYTES) return;
        const message = decode(data);
        if (!message || message.type !== "input") return;

        const session = this.tokens.get(message.token);
        if (!session) return;

        if (!session.limiter.allow()) {
            this.stats.inputsRateLimited++;
            return;
        }
        session.lastSeen = Date.now();

        // out-of-order or duplicate datagram: a newer input already replaced it.
        const missingBefore = session.inputSeq.missing;
        if (!session.inputSeq.accept(message.seq)) {
            this.stats.inputsRejected++;
            return;
        }
        this.stats.inputsLost += session.inputSeq.missing - missingBefore;

        // simulation validates values and drops old sequence numbers.
        const accepted = this.simulation.queueInput(
            session.id, message.heading, message.boost, message.seq
        );
        this.stats[accepted ? "inputsAccepted" : "inputsRejected"]++;

        // reply address is learned from the client's own packets, which works through NAT.
        if (accepted || !session.address) {
            session.address = { address: remote.address, port: remote.port };
        }
    }

    handleTick(state) {
        // deaths are one-time events, so send them reliably and fast.
        for (const id of state.deaths) {
            this.pendingDeaths.add(id);
            this.sessions.get(id)?.socket.write(frame({ type: "death", tick: state.tick }));
        }

        // fractional accumulator: gives 20 snapshots per 30 ticks exactly.
        this.snapshotCredit += this.options.snapshotRate / this.simulation.tickRate;
        if (this.snapshotCredit < 1 - 1e-9) return;
        this.snapshotCredit -= 1;

        const deaths = [...this.pendingDeaths];
        this.pendingDeaths.clear();
        const byId = new Map(state.snakes.map(snake => [snake.id, snake]));
        const nameOf = id => this.sessions.get(id)?.name ?? "";
        const leaderboard = state.leaderboard.slice(0, 10)
            .map(entry => ({ ...entry, name: nameOf(entry.id) }));

        for (const session of this.sessions.values()) {
            if (!session.address) continue;   // no UDP packet seen yet
            const self = byId.get(session.id);
            if (!self) continue;
            // While dead, this stays at the place of death.
            session.center = { x: self.x, y: self.y };

            const visible = filterState(state, session.id, session.center, this.options.viewRadius);
            visible.snakes = visible.snakes.map(snake => ({ ...snake, name: nameOf(snake.id) }));

            this.sendSnapshot(session, {
                type: "snapshot",
                seq: session.snapshotSeq++,   // receiver discards older snapshots
                tick: state.tick,
                ack: this.simulation.lastInputSequence.get(session.id) ?? -1,
                alive: self.alive,
                ...visible,
                leaderboard,
                deaths
            });
        }
    }

    sendSnapshot(session, snapshot) {
        let data;
        try {
            data = encode(snapshot);
        } catch (error) {
            // a value the protocol cannot carry must not stop the tick loop for everyone
            console.error(`Snapshot to ${session.id} not encodable:`, error.message);
            return;
        }
        this.stats.snapshotsSent++;
        this.stats.snapshotBytes += data.length;
        this.stats.largestSnapshot = Math.max(this.stats.largestSnapshot, data.length);
        this.udp.send(data, session.address.port, session.address.address, error => {
            if (error) console.error(`Snapshot to ${session.id} failed:`, error.message);
        });
    }

    reapIdle() {
        const cutoff = Date.now() - this.options.timeoutMs;
        for (const session of [...this.sessions.values()]) {
            if (session.lastSeen < cutoff) {
                this.stats.timeouts++;
                this.removeSession(session);
                session.socket.destroy();
            }
        }
    }
}
