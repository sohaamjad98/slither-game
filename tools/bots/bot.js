// Headless bot client (Role 5: testing and evaluation).
//
// Why it exists: the project goal is a game for ten or more players, and the
// network evaluation needs many clients whose traffic we can measure. A bot is
// a real client: it speaks the same protocol through the same shared library
// (common/protocol) as the desktop client, so anything it measures is what a
// player would experience. It has no window, so dozens can run in one process.
//
// What it does:
//   1. TCP: sends JOIN, waits for WELCOME (player id, UDP token, UDP port).
//   2. UDP: sends INPUT (heading + boost) at `inputRate` Hz, like the client.
//   3. UDP: receives SNAPSHOTs, steers toward the nearest pellet and away from
//      the world border, so it eats, grows, collides and dies like a player.
//   4. TCP: sends PING every `pingInterval` ms; the PONG gives round-trip time.
//
// What it measures (see metrics()):
//   - RTT from PING/PONG (TCP, so it includes any retransmission delay)
//   - snapshot rate, snapshot loss (gaps in the per-client snapshot sequence),
//     stale/reordered snapshots (older than one already accepted)
//   - input-to-ack delay: time from sending INPUT n until a snapshot reports
//     `ack >= n`, i.e. how long until the server has applied our steering
//   - bytes and packets in each direction on each transport (bandwidth)
//   - game events: deaths, respawns, score
//
// The bot never changes the server or protocol; it only observes what arrives.

import net from "node:net";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import { performance } from "node:perf_hooks";
import {
    encode, decode, frame, createFrameReader, SequenceWindow
} from "../../common/protocol/index.js";

// Small deterministic PRNG (mulberry32). A seed makes a bot's wandering and
// boosting repeatable, so two experiment runs differ only in the network.
export function createRandom(seed = Date.now()) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Distance from the border at which a bot turns back toward the middle.
// Bigger than one second of boost travel (200 units) plus a margin, so a bot
// only dies at the border when a test deliberately sends it there.
const WALL_MARGIN = 250;

// Input sequence numbers kept for input-to-ack timing. At 30 Hz this covers
// about 8 seconds, far more than any delay we test, while staying bounded.
const SENT_HISTORY = 256;

export class Bot extends EventEmitter {

    constructor(options = {}) {
        super();
        this.options = {
            host: "127.0.0.1",
            port: 4000,
            name: "bot",
            inputRate: 30,          // same as the desktop client
            pingInterval: 1000,     // same as the desktop client
            joinTimeout: 5000,
            behavior: "seek",       // "seek" (eat pellets), "straight", or "idle"
            boostChance: 0.02,      // per input; boosting spends length
            seed: undefined,
            ...options
        };
        this.random = createRandom(this.options.seed);

        this.playerId = null;
        this.welcome = null;
        this.alive = false;
        this.self = null;           // our snake in the latest snapshot
        this.lastSnapshot = null;
        this.heading = this.random() * Math.PI * 2;
        this.boost = false;
        this.override = null;       // { heading, boost } forced by a test
        this.inputSeq = 0;
        this.closed = false;

        this.snapshotWindow = new SequenceWindow();
        this.sentAt = new Map();    // input seq -> send time (ms)
        this.lastAck = -1;

        this.resetMetrics();
    }

    // Clears counters, so an experiment can skip the warm-up period.
    resetMetrics() {
        const now = performance.now();
        this.stats = {
            startedAt: now,
            joinMs: this.stats?.joinMs ?? null,
            tcpBytesIn: 0, tcpBytesOut: 0,
            udpBytesIn: 0, udpBytesOut: 0,
            udpPacketsIn: 0, udpPacketsOut: 0,
            snapshots: 0,           // accepted (newer than every earlier one)
            snapshotsStale: 0,      // arrived after a newer one: reordered or duplicate
            snapshotGapStart: this.snapshotWindow.missing,
            snapshotArrivals: [],   // arrival times of accepted snapshots
            rtt: [],                // ms, from PING/PONG
            inputAckDelay: [],      // ms, INPUT sent -> snapshot ack covers it
            deaths: 0,
            respawns: 0,
            maxScore: 0,
            pelletsEaten: 0         // count of score increases seen
        };
    }

    // Connects and resolves with the WELCOME message, or rejects with the
    // JOIN_ERROR reason / a timeout. Ready to play when this resolves.
    connect() {
        const { host, port, name, joinTimeout } = this.options;
        const started = performance.now();

        return new Promise((resolve, reject) => {
            const fail = error => {
                clearTimeout(timer);
                this.close({ graceful: false });
                reject(error);
            };
            const timer = setTimeout(() => fail(new Error("join timed out")), joinTimeout);

            const tcp = this.tcp = net.createConnection({ host, port });
            tcp.setNoDelay(true);   // small control messages should not wait for Nagle
            tcp.on("connect", () => this.sendTcp({ type: "join", name }));
            tcp.on("error", error => {
                if (!this.welcome) fail(error);
                else this.report(error);
            });
            tcp.on("close", () => {
                if (!this.welcome) fail(new Error("closed before welcome"));
                else if (!this.closed) {
                    // The server hung up on us (timeout, or it stopped).
                    this.emit("disconnect");
                    this.close({ graceful: false });
                }
            });

            tcp.on("data", createFrameReader(message => {
                if (message.type === "join_error") {
                    return fail(new Error(`join refused: ${message.reason}`));
                }
                if (message.type === "welcome" && !this.welcome) {
                    clearTimeout(timer);
                    this.stats.joinMs = performance.now() - started;
                    // Rates are per second of play, not counting time spent joining.
                    this.stats.startedAt = performance.now();
                    this.welcome = message;
                    this.playerId = message.playerId;
                    this.openUdp(message.udpPort, tcp.remoteAddress)
                        .then(() => resolve(message), fail);
                    return;
                }
                if (message.type === "pong") {
                    this.stats.rtt.push(performance.now() - message.time);
                } else if (message.type === "death") {
                    this.stats.deaths++;
                    this.emit("death", message);
                }
            }, () => fail(new Error("malformed TCP message from server"))));

            // Count received TCP bytes. Added after the frame reader so the
            // counter sees exactly the chunks the reader sees.
            tcp.on("data", chunk => { this.stats.tcpBytesIn += chunk.length; });
        });
    }

    async openUdp(udpPort, host) {
        const udp = this.udp = dgram.createSocket("udp4");
        udp.on("error", error => this.report(error));
        udp.on("message", data => this.handleDatagram(data));
        await new Promise(resolve => udp.bind(0, resolve));
        // connect() pins the remote, so datagrams from anywhere else are ignored by the OS.
        await new Promise(resolve => udp.connect(udpPort, host, resolve));

        // First INPUT tells the server where to send our snapshots.
        this.sendInput();
        this.inputTimer = setInterval(() => this.sendInput(), 1000 / this.options.inputRate);
        this.pingTimer = setInterval(
            () => this.sendTcp({ type: "ping", time: performance.now() }),
            this.options.pingInterval
        );
    }

    // An EventEmitter throws on an "error" event nobody listens to. A socket
    // error after joining (e.g. ECONNRESET when the server stops) is normal
    // during tests and experiments, so it is only reported to listeners.
    report(error) {
        if (!this.closed && this.listenerCount("error") > 0) this.emit("error", error);
    }

    sendTcp(message) {
        if (!this.tcp || this.tcp.destroyed || !this.tcp.writable) return;
        const data = frame(message);
        this.stats.tcpBytesOut += data.length;
        this.tcp.write(data);
    }

    sendInput() {
        if (!this.udp || !this.welcome || this.closed) return;
        const seq = ++this.inputSeq;
        const { heading, boost } = this.override ?? { heading: this.heading, boost: this.boost };
        const data = encode({ type: "input", token: this.welcome.token, seq, heading, boost });
        this.sentAt.set(seq, performance.now());
        if (this.sentAt.size > SENT_HISTORY) {
            this.sentAt.delete(this.sentAt.keys().next().value);   // Map keeps insertion order
        }
        this.stats.udpBytesOut += data.length;
        this.stats.udpPacketsOut++;
        this.udp.send(data, () => {});
    }

    handleDatagram(data) {
        const now = performance.now();
        this.stats.udpBytesIn += data.length;
        this.stats.udpPacketsIn++;

        const snapshot = decode(data);
        if (snapshot?.type !== "snapshot") return;
        // Same rule the client uses: only a newer sequence number is applied.
        if (!this.snapshotWindow.accept(snapshot.seq)) {
            this.stats.snapshotsStale++;
            return;
        }
        this.stats.snapshots++;
        this.stats.snapshotArrivals.push(now);

        // The ack echoes the newest input the server applied. Timing it
        // against our send time measures one-way-up + queueing + one-way-down.
        if (snapshot.ack > this.lastAck) {
            const sent = this.sentAt.get(snapshot.ack);
            if (sent !== undefined) this.stats.inputAckDelay.push(now - sent);
            this.lastAck = snapshot.ack;
        }

        const wasAlive = this.alive;
        this.alive = snapshot.alive;
        if (!wasAlive && snapshot.alive && this.lastSnapshot) {
            this.stats.respawns++;
            this.emit("respawn");
        }

        const previousScore = this.self?.score ?? 0;
        this.self = snapshot.snakes.find(snake => snake.id === this.playerId) ?? null;
        if (this.self && snapshot.alive) {
            if (this.self.score > previousScore && wasAlive) this.stats.pelletsEaten++;
            this.stats.maxScore = Math.max(this.stats.maxScore, this.self.score);
        }
        this.lastSnapshot = snapshot;
        this.steer(snapshot);
        this.emit("snapshot", snapshot);
    }

    // Chooses the next heading. Deliberately simple: the point is realistic
    // traffic and game events, not a strong player.
    steer(snapshot) {
        const self = this.self;
        if (!self || !snapshot.alive || this.options.behavior === "idle") return;
        if (this.options.behavior === "straight") return;

        const { width, height } = this.welcome;
        const nearWall = self.x < WALL_MARGIN || self.y < WALL_MARGIN ||
            self.x > width - WALL_MARGIN || self.y > height - WALL_MARGIN;

        if (nearWall) {
            this.heading = Math.atan2(height / 2 - self.y, width / 2 - self.x);
            this.boost = false;
            return;
        }

        let best = null;
        let bestDistance = Infinity;
        for (const pellet of snapshot.pellets) {
            const distance = Math.hypot(pellet.x - self.x, pellet.y - self.y);
            if (distance < bestDistance) {
                best = pellet;
                bestDistance = distance;
            }
        }
        if (best) {
            this.heading = Math.atan2(best.y - self.y, best.x - self.x);
        } else {
            this.heading += (this.random() - 0.5) * 0.6;   // wander until pellets come into view
        }
        this.boost = this.random() < this.options.boostChance;
    }

    // Forces a heading/boost (null to go back to the behavior). Tests use it to
    // drive a bot into a wall or another snake.
    setOverride(override) {
        this.override = override;
    }

    // Summary of everything measured since the last resetMetrics().
    metrics() {
        const s = this.stats;
        const seconds = Math.max(1e-9, (performance.now() - s.startedAt) / 1000);
        const lost = this.snapshotWindow.missing - s.snapshotGapStart;
        return {
            playerId: this.playerId,
            seconds,
            joinMs: s.joinMs,
            snapshots: s.snapshots,
            snapshotRate: s.snapshots / seconds,
            snapshotsLost: lost,
            snapshotsStale: s.snapshotsStale,
            snapshotLoss: lost / Math.max(1, lost + s.snapshots),
            snapshotInterval: summarize(intervals(s.snapshotArrivals)),
            rtt: summarize(s.rtt),
            inputAckDelay: summarize(s.inputAckDelay),
            downKbps: (s.udpBytesIn + s.tcpBytesIn) * 8 / 1000 / seconds,
            upKbps: (s.udpBytesOut + s.tcpBytesOut) * 8 / 1000 / seconds,
            udpBytesIn: s.udpBytesIn,
            udpBytesOut: s.udpBytesOut,
            tcpBytesIn: s.tcpBytesIn,
            tcpBytesOut: s.tcpBytesOut,
            udpPacketsIn: s.udpPacketsIn,
            udpPacketsOut: s.udpPacketsOut,
            deaths: s.deaths,
            respawns: s.respawns,
            maxScore: s.maxScore,
            pelletsEaten: s.pelletsEaten
        };
    }

    // graceful: send LEAVE first (a player quitting from the menu).
    // not graceful: just drop the sockets (a crash or pulled cable); the
    // server only notices through its 5-second silence timeout.
    close({ graceful = true } = {}) {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.inputTimer);
        clearInterval(this.pingTimer);
        if (this.tcp) {
            if (graceful && this.welcome && this.tcp.writable) {
                this.tcp.end(frame({ type: "leave" }));
            } else {
                this.tcp.destroy();
            }
        }
        if (this.udp) {
            try { this.udp.close(); } catch { /* already closed */ }
        }
        this.emit("close");
    }
}

function intervals(times) {
    const out = [];
    for (let i = 1; i < times.length; i++) out.push(times[i] - times[i - 1]);
    return out;
}

// Mean, percentiles and standard deviation of a list of samples (ms).
// Percentiles (not just the mean) because a game feels its worst moments:
// a p95 of 300 ms is noticeable even when the mean is 60 ms.
export function summarize(samples) {
    if (samples.length === 0) {
        return { count: 0, mean: null, min: null, p50: null, p95: null, p99: null, max: null, stdev: null };
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const pick = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
    const mean = sorted.reduce((sum, x) => sum + x, 0) / sorted.length;
    const variance = sorted.reduce((sum, x) => sum + (x - mean) ** 2, 0) / sorted.length;
    return {
        count: sorted.length,
        mean,
        min: sorted[0],
        p50: pick(0.5),
        p95: pick(0.95),
        p99: pick(0.99),
        max: sorted[sorted.length - 1],
        stdev: Math.sqrt(variance)
    };
}
