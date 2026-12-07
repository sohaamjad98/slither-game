// One evaluation run (Role 5): server + impairment relay + N bots, all in one
// process on loopback, measured for a fixed time.
//
//   node tools/eval/scenario.js --players 10 --latency 50 --jitter 10 --loss 0.05 --duration 20
//
// Writes a JSON summary (and, with --csv, a per-second time series).
//
// Why everything runs in one process: it needs no setup, gives every run the
// same machine, and lets instrumentServer() time the real server's ticks.
// The cost is that bots and relay share the CPU with the server, so the tick
// times here are an upper bound; loopback itself adds well under 1 ms.
//
// The bots always go through the relay, even with no impairment, so the
// baseline includes the relay's own small overhead and runs are comparable.

import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { Bot } from "../bots/bot.js";
import { ImpairmentRelay } from "../netem/relay.js";
import { instrumentServer, aggregate, TimeSeries } from "./metrics.js";

export async function runScenario(options = {}) {
    const o = {
        players: 10,
        latency: 0,         // one-way ms, each direction
        jitter: 0,          // ± ms
        loss: 0,            // 0..1, each direction
        duration: 10,       // seconds measured
        warmup: 2,          // seconds before measuring (joins, first snapshots)
        seed: 1,
        pingInterval: 250,  // more RTT samples than the client's 1 s, same message
        label: null,
        ...options
    };

    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0 });
    await server.start();
    const instrument = instrumentServer(server);
    const relay = new ImpairmentRelay({
        serverTcpPort: server.tcpPort,
        latency: o.latency, jitter: o.jitter, loss: o.loss, seed: o.seed
    });
    await relay.start();

    const bots = [];
    let series = null;
    try {
        for (let i = 0; i < o.players; i++) {
            const bot = new Bot({
                port: relay.tcpPort, name: `bot${i + 1}`, seed: o.seed * 1000 + i,
                pingInterval: o.pingInterval,
                // Under heavy impairment the handshake itself can take a while.
                joinTimeout: 5000 + 4 * (o.latency + o.jitter) + 2000
            });
            bots.push(bot);
            await bot.connect();
        }

        await sleep(o.warmup * 1000);
        for (const bot of bots) bot.resetMetrics();
        instrument.reset();
        relay.resetStats();
        const serverBefore = { ...server.stats };
        series = new TimeSeries({ bots, server, instrument });
        series.start();

        await sleep(o.duration * 1000);
        series.stop();

        const serverStats = Object.fromEntries(
            Object.entries(server.stats).map(([key, value]) => [key, value - (serverBefore[key] ?? 0)])
        );
        return {
            label: o.label,
            conditions: { players: o.players, latency: o.latency, jitter: o.jitter, loss: o.loss, duration: o.duration },
            clients: aggregate(bots),
            server: {
                ...instrument.summary(),
                sessions: server.sessions.size,
                snapshotBytesPerSecond: serverStats.snapshotBytes / o.duration,
                snapshotsSent: serverStats.snapshotsSent,
                largestSnapshot: server.stats.largestSnapshot,
                inputsAccepted: serverStats.inputsAccepted,
                inputsLost: serverStats.inputsLost,
                inputsRejected: serverStats.inputsRejected,
                timeouts: serverStats.timeouts
            },
            relay: { ...relay.stats },
            series: series.rows,
            csv: series.toCsv()
        };
    } finally {
        series?.stop();
        for (const bot of bots) bot.close();
        await sleep(100);   // let LEAVE messages pass through before closing
        instrument.restore();
        await relay.stop();
        await server.stop();
    }
}

export function parseArgs(argv) {
    const args = { players: 10, latency: 0, jitter: 0, loss: 0, duration: 10, warmup: 2, seed: 1, out: null, csv: null };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i].replace(/^--/, "");
        const value = argv[++i];
        if (!(key in args) || value === undefined) throw new Error(`unknown or incomplete option --${key}`);
        args[key] = ["out", "csv"].includes(key) ? value : Number(value);
    }
    return args;
}

const fmt = (x, digits = 1) => (x === null || x === undefined ? "-" : x.toFixed(digits));

export function describe(result) {
    const { conditions: c, clients: k, server: s } = result;
    return [
        `players ${c.players}, latency ${c.latency} ms, jitter ±${c.jitter} ms, loss ${(c.loss * 100).toFixed(0)}%, ${c.duration} s`,
        `  snapshots   ${fmt(k.snapshotRate)}/s per player, ${fmt(k.snapshotLoss * 100)}% lost, ${k.snapshotsStale} stale`,
        `  RTT         p50 ${fmt(k.rtt.p50)} ms, p95 ${fmt(k.rtt.p95)} ms (${k.rtt.count} samples)`,
        `  input->ack  p50 ${fmt(k.inputAckDelay.p50)} ms, p95 ${fmt(k.inputAckDelay.p95)} ms`,
        `  bandwidth   ${fmt(k.downKbps, 0)} kbit/s down, ${fmt(k.upKbps, 0)} kbit/s up per player`,
        `  server      ${fmt(s.tickRate)} ticks/s, tick p50 ${fmt(s.tickMs.p50, 3)} ms, ` +
            `max ${fmt(s.tickMs.max, 2)} ms (budget ${fmt(s.tickBudgetMs)} ms, ${s.ticksOverBudget} over)`,
        `  game        ${k.deaths} deaths, ${k.respawns} respawns, ${k.pelletsEaten} pellets eaten`
    ].join("\n");
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const result = await runScenario(args);
    console.log(describe(result));
    const { csv, ...json } = result;
    if (args.out) writeFileSync(args.out, JSON.stringify(json, null, 2));
    if (args.csv) writeFileSync(args.csv, csv);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
