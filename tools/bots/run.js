// Command-line bot swarm (Role 5).
//
// Starts N headless bots against a running server, so the game can be shown
// or load-tested with ten or more players without ten people. Prints a short
// status line every few seconds and, at the end, a per-bot metrics summary.
//
//   node tools/bots/run.js --count 10 --host 127.0.0.1 --port 4000 --duration 60
//   node tools/bots/run.js --count 9            # fill a game up to ten with you
//   node tools/bots/run.js --count 1 --duration 0   # run until Ctrl+C or killed
//
// Options:
//   --count N        number of bots (default 10)
//   --host H         server host (default 127.0.0.1)
//   --port P         server TCP port (default 4000; use the relay's port to
//                    send the bots through tools/netem)
//   --duration S     seconds to play, 0 = until interrupted (default 0)
//   --out FILE       write the final metrics as JSON
//   --seed N         base seed; bot i uses seed + i (default 1)
//   --behavior B     seek | straight | idle (default seek)
//   --quiet          no periodic status lines
//
// Exit code 0 when every bot joined, 1 otherwise.

import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Bot } from "./bot.js";

export function parseArgs(argv) {
    const args = { count: 10, host: "127.0.0.1", port: 4000, duration: 0, seed: 1, behavior: "seek", quiet: false, out: null };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i].replace(/^--/, "");
        if (key === "quiet") { args.quiet = true; continue; }
        const value = argv[++i];
        if (!(key in args) || value === undefined) throw new Error(`unknown or incomplete option --${key}`);
        args[key] = ["host", "behavior", "out"].includes(key) ? value : Number(value);
    }
    return args;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const bots = [];
    for (let i = 0; i < args.count; i++) {
        bots.push(new Bot({
            host: args.host,
            port: args.port,
            name: `bot${i + 1}`,
            seed: args.seed + i,
            behavior: args.behavior
        }));
    }

    // Join one after another with a small gap: a crowd joining in the same
    // millisecond is not how players arrive, and spawn placement is easier.
    let joined = 0;
    for (const bot of bots) {
        try {
            await bot.connect();
            joined++;
        } catch (error) {
            console.error(`${bot.options.name}: ${error.message}`);
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    console.log(`${joined}/${bots.length} bots joined ${args.host}:${args.port}`);

    const status = args.quiet ? null : setInterval(() => {
        const live = bots.filter(bot => bot.welcome && !bot.closed);
        const m = live.map(bot => bot.metrics());
        const avg = key => m.reduce((sum, x) => sum + (x[key] ?? 0), 0) / Math.max(1, m.length);
        const rtt = m.map(x => x.rtt.mean).filter(x => x !== null);
        console.log(
            `bots ${live.length}  snapshots/s ${avg("snapshotRate").toFixed(1)}  ` +
            `loss ${(avg("snapshotLoss") * 100).toFixed(1)}%  ` +
            `rtt ${rtt.length ? (rtt.reduce((a, b) => a + b, 0) / rtt.length).toFixed(1) : "-"} ms  ` +
            `down ${avg("downKbps").toFixed(0)} kbit/s  deaths ${m.reduce((s, x) => s + x.deaths, 0)}`
        );
    }, 5000);

    const finish = () => {
        clearInterval(status);
        const results = bots.filter(bot => bot.welcome).map(bot => ({ name: bot.options.name, ...bot.metrics() }));
        for (const bot of bots) bot.close();
        if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2));
        for (const r of results) {
            console.log(
                `${r.name.padEnd(6)} ${String(r.playerId).padEnd(10)} snaps ${r.snapshots} ` +
                `(${r.snapshotRate.toFixed(1)}/s, ${(r.snapshotLoss * 100).toFixed(1)}% lost)  ` +
                `rtt p50 ${fmt(r.rtt.p50)} ms  deaths ${r.deaths}  max score ${r.maxScore}`
            );
        }
        process.exitCode = joined === bots.length ? 0 : 1;
        // Give LEAVE messages a moment to flush before the process exits.
        setTimeout(() => process.exit(), 200);
    };

    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
    if (args.duration > 0) setTimeout(finish, args.duration * 1000);
}

const fmt = x => (x === null ? "-" : x.toFixed(1));

// Only run when executed directly, so tests can import parseArgs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
