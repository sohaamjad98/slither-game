// Performance experiments for the report (Role 5).
//
//   node tools/eval/experiments.js            # every sweep, about 6 minutes
//   node tools/eval/experiments.js --quick    # 3 s per run, for a smoke test
//   node tools/eval/experiments.js --only loss,players
//
// Each sweep changes one condition and holds the rest at a baseline of ten
// players on a clean network, so every chart isolates one cause:
//
//   latency  one-way delay 0..200 ms     -> RTT and input-to-ack delay
//   loss     0..30 % each way            -> measured loss, snapshot rate, TCP RTT
//   jitter   ±0..100 ms on 100 ms delay  -> reordered (stale) snapshots, gaps
//   players  1..32 (the server maximum)  -> bandwidth, snapshot size, tick time
//   phases   30 s: clean, then bad (100 ms, ±20 ms, 10 %), then clean again
//            -> does the game recover once the network does?
//
// Results go to docs/report/evaluation/results.json (and one CSV per sweep);
// tools/eval/charts.js turns that file into the report's figures.

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { Bot } from "../bots/bot.js";
import { ImpairmentRelay } from "../netem/relay.js";
import { runScenario, describe } from "./scenario.js";
import { instrumentServer, TimeSeries } from "./metrics.js";

const OUT_DIR = fileURLToPath(new URL("../../docs/report/evaluation/", import.meta.url));

export const SWEEPS = {
    latency: [0, 25, 50, 100, 150, 200].map(latency => ({ latency })),
    loss: [0, 0.01, 0.05, 0.1, 0.2, 0.3].map(loss => ({ loss })),
    jitter: [0, 10, 25, 50, 100].map(jitter => ({ latency: 100, jitter })),
    players: [1, 5, 10, 20, 32].map(players => ({ players }))
};

// The numbers each chart and table needs, flattened to one row per run.
function row(sweep, result) {
    const { conditions: c, clients: k, server: s } = result;
    const inputsSeen = s.inputsAccepted + s.inputsRejected + s.inputsLost;
    return {
        sweep,
        players: c.players, latency: c.latency, jitter: c.jitter, loss: c.loss,
        snapshotRate: k.snapshotRate,
        snapshotLoss: k.snapshotLoss,
        staleShare: k.snapshotsStale / Math.max(1, k.snapshotsStale + k.snapshotRate * c.duration * c.players),
        snapshotGapP95: k.snapshotInterval.p95,
        rttP50: k.rtt.p50, rttP95: k.rtt.p95,
        ackP50: k.inputAckDelay.p50, ackP95: k.inputAckDelay.p95,
        inputLoss: s.inputsLost / Math.max(1, inputsSeen),
        downKbps: k.downKbps, upKbps: k.upKbps,
        // Mean size of a snapshot the server sent (not received: under loss
        // fewer arrive, but each one is the same size).
        snapshotBytes: s.snapshotBytesPerSecond * c.duration / Math.max(1, s.snapshotsSent),
        largestSnapshot: s.largestSnapshot,
        tickRate: s.tickRate, tickP50: s.tickMs.p50, tickP99: s.tickMs.p99, tickMax: s.tickMs.max,
        ticksOverBudget: s.ticksOverBudget,
        sessionsAtEnd: s.sessions, timeouts: s.timeouts,
        deaths: k.deaths, pelletsEaten: k.pelletsEaten
    };
}

function toCsv(rows) {
    const keys = Object.keys(rows[0]);
    const cell = v => (v === null || v === undefined ? "" : typeof v === "number" ? +v.toFixed(4) : v);
    return [keys.join(","), ...rows.map(r => keys.map(k => cell(r[k])).join(","))].join("\n") + "\n";
}

// Clean -> impaired -> clean on one set of connected players, sampled each
// second. Shows the transition, which whole-run averages hide.
export async function runPhases({ players = 10, phaseSeconds = 10, bad = { latency: 100, jitter: 20, loss: 0.1 } } = {}) {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0 });
    await server.start();
    const instrument = instrumentServer(server);
    const relay = new ImpairmentRelay({ serverTcpPort: server.tcpPort, seed: 11 });
    await relay.start();
    const bots = [];
    try {
        for (let i = 0; i < players; i++) {
            const bot = new Bot({ port: relay.tcpPort, name: `bot${i + 1}`, seed: 500 + i, pingInterval: 250 });
            bots.push(bot);
            await bot.connect();
        }
        await sleep(2000);
        const series = new TimeSeries({ bots, server, instrument });
        series.start();
        await sleep(phaseSeconds * 1000);
        relay.setConditions(bad);
        await sleep(phaseSeconds * 1000);
        relay.setConditions({ latency: 0, jitter: 0, loss: 0 });
        await sleep(phaseSeconds * 1000 + 100);
        series.stop();
        return {
            phases: [
                { from: 0, to: phaseSeconds, label: "clean" },
                { from: phaseSeconds, to: 2 * phaseSeconds, label: "impaired", ...bad },
                { from: 2 * phaseSeconds, to: 3 * phaseSeconds, label: "clean" }
            ],
            sessionsAtEnd: server.sessions.size,
            timeouts: server.stats.timeouts,
            rows: series.rows
        };
    } finally {
        for (const bot of bots) bot.close();
        await sleep(100);
        instrument.restore();
        await relay.stop();
        await server.stop();
    }
}

async function main() {
    const argv = process.argv.slice(2);
    const quick = argv.includes("--quick");
    const onlyIndex = argv.indexOf("--only");
    const only = onlyIndex >= 0 ? argv[onlyIndex + 1].split(",") : [...Object.keys(SWEEPS), "phases"];
    const duration = quick ? 3 : 15;
    const warmup = quick ? 1 : 3;

    mkdirSync(OUT_DIR, { recursive: true });
    const file = OUT_DIR + "results.json";
    // Keep sweeps that were not re-run this time.
    const results = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    results.meta = {
        date: new Date().toISOString(),
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        durationPerRun: duration,
        warmup,
        quick
    };

    for (const sweep of only.filter(name => name in SWEEPS)) {
        const rows = [];
        for (const point of SWEEPS[sweep]) {
            const result = await runScenario({ players: 10, duration, warmup, seed: 1, ...point, label: sweep });
            console.log(`[${sweep}] ${describe(result)}\n`);
            rows.push(row(sweep, result));
        }
        results[sweep] = rows;
        writeFileSync(OUT_DIR + `${sweep}.csv`, toCsv(rows));
        writeFileSync(file, JSON.stringify(results, null, 2));
    }

    if (only.includes("phases")) {
        const phases = await runPhases({ phaseSeconds: quick ? 4 : 10 });
        console.log(`[phases] ${phases.rows.length} samples, sessions at end ${phases.sessionsAtEnd}, timeouts ${phases.timeouts}`);
        results.phases = phases;
        writeFileSync(OUT_DIR + "phases.csv", toCsv(phases.rows));
        writeFileSync(file, JSON.stringify(results, null, 2));
    }
    console.log(`Results written to ${file}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await main();
}
