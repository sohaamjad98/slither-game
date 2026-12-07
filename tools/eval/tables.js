// Writes the evaluation's full results as Markdown tables (Role 5).
//
//   node tools/eval/tables.js     # reads docs/report/evaluation/results.json
//
// Why generated: the report quotes dozens of measurements, and copying them
// by hand invites mistakes. The tables in report §4.5 are pasted from the
// file this writes (docs/report/evaluation/tables.md, Tables 7-10), so after re-running
// the experiments the report can be updated without retyping a number.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../../docs/report/evaluation/", import.meta.url));

const fixed = digits => v => (v === null || v === undefined || !Number.isFinite(v) ? "–" : v.toFixed(digits));
const percent = v => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(1)}`);
const integer = v => (v === null || v === undefined ? "–" : Math.round(v).toLocaleString("en-US"));

// columns: [header, value(row), right-aligned?]
function table(rows, columns) {
    const head = `| ${columns.map(c => c[0]).join(" | ")} |`;
    const rule = `| ${columns.map(c => (c[2] === false ? "---" : "--:")).join(" | ")} |`;
    const body = rows.map(r => `| ${columns.map(c => c[1](r)).join(" | ")} |`);
    return [head, rule, ...body].join("\n");
}

// Columns shared by the three network sweeps, so they can be compared.
const NETWORK = [
    ["Snapshots/s", r => fixed(1)(r.snapshotRate)],
    ["Snapshot loss %", r => percent(r.snapshotLoss)],
    ["Input loss %", r => percent(r.inputLoss)],
    ["RTT p50 (ms)", r => fixed(1)(r.rttP50)],
    ["RTT p95 (ms)", r => fixed(1)(r.rttP95)],
    ["Input→ack p50 (ms)", r => fixed(1)(r.ackP50)],
    ["Down (kbit/s)", r => integer(r.downKbps)]
];

export function tables(results, firstNumber = 7) {
    let n = firstNumber;
    const out = [];
    const add = (rows, columns, caption) => {
        out.push(table(rows, columns), "", `*Table ${n++}. ${caption}*`, "");
    };

    // Latency adds no loss (every loss column was 0), so those are left out.
    if (results.latency) add(results.latency,
        [["Latency (ms)", r => r.latency], ...NETWORK.filter(c => !c[0].includes("loss"))],
        "Latency sweep: ten players, one-way latency added in each direction. No packets were lost.");
    if (results.loss) add(results.loss,
        [["Loss %", r => percent(r.loss)], ...NETWORK],
        "Loss sweep: ten players, UDP loss in each direction (a lost TCP chunk waits 200 ms).");
    if (results.jitter) add(results.jitter,
        // Under jitter, snapshot "loss" is exactly the stale share (a
        // reordered snapshot is counted as a gap, then discarded when it
        // arrives late), so only the stale column is shown.
        [["Jitter (± ms)", r => r.jitter],
            ["Stale %", r => percent(r.staleShare)],
            ["Gap p95 (ms)", r => fixed(0)(r.snapshotGapP95)],
            ...NETWORK.filter(c => !["Snapshot loss %", "Down (kbit/s)"].includes(c[0]))],
        "Jitter sweep: ten players, 100 ms one-way latency plus jitter. Stale = arrived after a newer snapshot and was discarded; input loss counts reordered inputs the server discarded.");
    if (results.players) add(results.players,
        [["Players", r => r.players],
            ["Snapshots/s", r => fixed(1)(r.snapshotRate)],
            ["Down (kbit/s)", r => integer(r.downKbps)],
            ["Mean snapshot (B)", r => integer(r.snapshotBytes)],
            ["Largest snapshot (B)", r => integer(r.largestSnapshot)],
            ["Ticks/s", r => fixed(1)(r.tickRate)],
            ["Tick p50 (ms)", r => fixed(2)(r.tickP50)],
            ["Tick p99 (ms)", r => fixed(2)(r.tickP99)],
            ["Tick max (ms)", r => fixed(2)(r.tickMax)]],
        "Scale sweep: clean network, 1 to 32 players (the server's maximum). Upstream was 4.9 kbit/s per player at every size.");
    return out.join("\n").trimEnd() + "\n";
}

function main() {
    const results = JSON.parse(readFileSync(DIR + "results.json", "utf8"));
    writeFileSync(DIR + "tables.md", tables(results));
    console.log("docs/report/evaluation/tables.md");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    main();
}
