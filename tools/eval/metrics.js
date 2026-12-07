// Metrics collection for the evaluation (Role 5).
//
// Three pieces:
//   instrumentServer(server)  measures server tick time from outside the
//                             server code, by wrapping methods on one running
//                             GameServer instance (the source is not changed)
//   aggregate(bots)           combines per-bot metrics into one row
//   TimeSeries                samples every bot and the server once per
//                             interval, for charts over time
//
// Why measure from outside: the evaluation must not change the behaviour it
// measures, and the team's rule is that each role owns its own code. Wrapping
// an instance's methods only adds two performance.now() calls per tick.

import { performance } from "node:perf_hooks";
import { summarize } from "../bots/bot.js";

// Records, for every simulation tick:
//   tickMs      the whole tick: simulation step plus building and sending
//               every player's snapshot (the server's critical path)
//   snapshotMs  just the networking part (interest filtering, encoding, send)
// A tick must finish within 1000/tickRate ms (33.3 ms at 30 Hz) or the game
// slows down; that budget is what these numbers are compared against.
export function instrumentServer(server) {
    const simulation = server.simulation;
    const samples = { tickMs: [], snapshotMs: [], tickTimes: [] };

    // Only class methods are wrapped; an instance that already has its own
    // tick/handleTick (e.g. a test double) is left alone.
    if (Object.hasOwn(simulation, "tick") || Object.hasOwn(server, "handleTick")) {
        throw new Error("server is already instrumented");
    }
    const originalTick = simulation.tick;
    simulation.tick = function (...args) {
        const start = performance.now();
        try {
            return originalTick.apply(this, args);
        } finally {
            samples.tickMs.push(performance.now() - start);
            samples.tickTimes.push(start);
        }
    };

    // GameServer.start() registers `state => this.handleTick(state)`, so an
    // instance property replaces the method for that call too.
    const originalHandleTick = server.handleTick;
    server.handleTick = function (...args) {
        const start = performance.now();
        try {
            return originalHandleTick.apply(this, args);
        } finally {
            samples.snapshotMs.push(performance.now() - start);
        }
    };

    return {
        samples,
        reset() {
            samples.tickMs.length = 0;
            samples.snapshotMs.length = 0;
            samples.tickTimes.length = 0;
        },
        summary() {
            const times = samples.tickTimes;
            const seconds = times.length > 1 ? (times[times.length - 1] - times[0]) / 1000 : 0;
            const budget = 1000 / simulation.tickRate;
            return {
                ticks: samples.tickMs.length,
                tickRate: seconds > 0 ? (times.length - 1) / seconds : null,
                tickBudgetMs: budget,
                ticksOverBudget: samples.tickMs.filter(ms => ms > budget).length,
                tickMs: summarize(samples.tickMs),
                snapshotMs: summarize(samples.snapshotMs)
            };
        },
        // Puts the instance back exactly as it was: the wrappers are own
        // properties shadowing the class methods, so deleting them is enough.
        restore() {
            delete simulation.tick;
            delete server.handleTick;
        }
    };
}

const mean = values => {
    const present = values.filter(v => v !== null && v !== undefined && Number.isFinite(v));
    return present.length ? present.reduce((a, b) => a + b, 0) / present.length : null;
};

// One row for a set of bots. Rates and bandwidth are means per player;
// latency percentiles pool every bot's samples, so a slow minority shows up
// in p95 instead of being averaged away.
export function aggregate(bots) {
    const m = bots.map(bot => bot.metrics());
    const pooled = key => summarize(bots.flatMap(bot => bot.stats[key]));
    const lost = m.reduce((sum, x) => sum + x.snapshotsLost, 0);
    const received = m.reduce((sum, x) => sum + x.snapshots, 0);
    return {
        players: m.length,
        snapshotRate: mean(m.map(x => x.snapshotRate)),
        snapshotLoss: lost / Math.max(1, lost + received),
        snapshotsStale: m.reduce((sum, x) => sum + x.snapshotsStale, 0),
        rtt: pooled("rtt"),
        inputAckDelay: pooled("inputAckDelay"),
        snapshotInterval: summarize(bots.flatMap(bot => {
            const t = bot.stats.snapshotArrivals;
            return t.slice(1).map((time, i) => time - t[i]);
        })),
        downKbps: mean(m.map(x => x.downKbps)),
        upKbps: mean(m.map(x => x.upKbps)),
        deaths: m.reduce((sum, x) => sum + x.deaths, 0),
        respawns: m.reduce((sum, x) => sum + x.respawns, 0),
        pelletsEaten: m.reduce((sum, x) => sum + x.pelletsEaten, 0)
    };
}

// Samples once per `intervalMs`: what each second of the run looked like.
// Each row holds deltas since the previous row, so a spike or stall is
// visible instead of being smoothed into a whole-run average.
export class TimeSeries {

    constructor({ bots, server, instrument, intervalMs = 1000 }) {
        this.bots = bots;
        this.server = server;
        this.instrument = instrument;
        this.intervalMs = intervalMs;
        this.rows = [];
    }

    start() {
        this.t0 = performance.now();
        this.previous = this.counters();
        this.timer = setInterval(() => this.sample(), this.intervalMs);
    }

    stop() {
        clearInterval(this.timer);
    }

    counters() {
        const live = this.bots.filter(bot => bot.welcome && !bot.closed);
        let snapshots = 0, lost = 0, bytesIn = 0, rttCount = 0;
        for (const bot of live) {
            snapshots += bot.stats.snapshots;
            lost += bot.snapshotWindow.missing;
            bytesIn += bot.stats.udpBytesIn + bot.stats.tcpBytesIn;
            rttCount += bot.stats.rtt.length;
        }
        return {
            at: performance.now(),
            players: live.length,
            sessions: this.server?.sessions.size ?? null,
            snapshots, lost, bytesIn,
            ticks: this.instrument?.samples.tickMs.length ?? 0,
            rttIndex: new Map(live.map(bot => [bot, bot.stats.rtt.length])),
            rttCount
        };
    }

    sample() {
        const now = this.counters();
        const before = this.previous;
        const seconds = (now.at - before.at) / 1000;
        const players = Math.max(1, now.players);
        const snapshots = now.snapshots - before.snapshots;
        const lost = now.lost - before.lost;

        // RTT samples that arrived during this interval only.
        const rtts = [];
        for (const [bot, index] of now.rttIndex) {
            rtts.push(...bot.stats.rtt.slice(before.rttIndex.get(bot) ?? 0, index));
        }
        const tickMs = this.instrument
            ? this.instrument.samples.tickMs.slice(before.ticks, now.ticks)
            : [];

        this.rows.push({
            t: (now.at - this.t0) / 1000,
            players: now.players,
            sessions: now.sessions,
            snapshotRate: snapshots / seconds / players,
            snapshotLoss: lost / Math.max(1, lost + snapshots),
            rttMean: mean(rtts),
            downKbps: (now.bytesIn - before.bytesIn) * 8 / 1000 / seconds / players,
            tickRate: (now.ticks - before.ticks) / seconds,
            tickMsMax: tickMs.length ? Math.max(...tickMs) : null
        });
        this.previous = now;
    }

    toCsv() {
        if (!this.rows.length) return "";
        const keys = Object.keys(this.rows[0]);
        const cell = v => (v === null ? "" : typeof v === "number" ? +v.toFixed(3) : v);
        return [keys.join(","), ...this.rows.map(row => keys.map(k => cell(row[k])).join(","))].join("\n") + "\n";
    }
}
