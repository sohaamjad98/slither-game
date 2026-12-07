// Renders the evaluation figures (Role 5) as standalone SVG files.
//
//   node tools/eval/charts.js     # reads docs/report/evaluation/results.json
//
// Why hand-written SVG: the report and slides need static images, the
// project has no plotting dependency, and SVG stays sharp in a PDF.
//
// Chart conventions (kept the same in every figure so they read as a set):
//   - one y-axis per chart; two measures with different units get two charts
//   - at most three series, in a fixed colour order (blue, orange, aqua),
//     each also with its own marker shape, so colour is never the only cue
//   - every series is labelled directly at its last point, and a legend
//     sits above the plot; text is always grey/black, never series-coloured
//   - a dashed grey line is a reference (ideal value or target), not data
//   - light grid and axes, so the data is the darkest thing on the page

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../../docs/report/", import.meta.url));

const THEME = {
    surface: "#ffffff",
    text: "#191919",
    textSecondary: "#666666",
    grid: "#e6e6e6",
    axis: "#bdbdbd",
    reference: "#8c8c8c",
    band: "#f1f1f1",
    // Categorical slots 1-3 of the validated reference palette (light mode).
    series: ["#257de0", "#f47230", "#00b894"],
    markers: ["circle", "square", "diamond"]
};

const W = 680, H = 416;
const M = { top: 92, right: 150, bottom: 72, left: 64 };
const PW = W - M.left - M.right, PH = H - M.top - M.bottom;

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = x => +x.toFixed(1);

// "Nice" axis ticks (1, 2, 2.5 or 5 times a power of ten), about `count` of them.
export function niceTicks(min, max, count = 5) {
    if (max === min) max = min + 1;
    const raw = (max - min) / count;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw);
    const start = Math.floor(min / step) * step;
    const ticks = [];
    for (let v = start; v <= max + step * 1e-9; v += step) ticks.push(+v.toFixed(10));
    if (ticks[ticks.length - 1] < max) ticks.push(+(ticks[ticks.length - 1] + step).toFixed(10));
    return ticks;
}

function marker(shape, x, y, color) {
    // 8 px marks with a 2 px surface ring, so overlapping points stay distinct.
    const ring = `stroke="${THEME.surface}" stroke-width="2"`;
    if (shape === "square") return `<rect x="${num(x - 4.5)}" y="${num(y - 4.5)}" width="9" height="9" rx="1.5" fill="${color}" ${ring}/>`;
    if (shape === "diamond") return `<path d="M${num(x)} ${num(y - 6)}L${num(x + 6)} ${num(y)}L${num(x)} ${num(y + 6)}L${num(x - 6)} ${num(y)}Z" fill="${color}" ${ring}/>`;
    return `<circle cx="${num(x)}" cy="${num(y)}" r="4.5" fill="${color}" ${ring}/>`;
}

// Pushes direct labels apart vertically so they never overlap.
function spreadLabels(labels, minGap = 15) {
    const sorted = [...labels].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].y - sorted[i - 1].y < minGap) sorted[i].y = sorted[i - 1].y + minGap;
    }
    const overflow = sorted.length ? sorted[sorted.length - 1].y - (M.top + PH) : 0;
    if (overflow > 0) sorted.forEach(l => { l.y -= overflow; });
    return labels;
}

// spec: { title, subtitle, xLabel, yLabel, xFormat, yFormat, series: [{ name, points: [[x, y]] }],
//         reference?: { name, points }, band?: { from, to, label }, yMin?, yMax?, markers? (default true) }
export function lineChart(spec) {
    const all = spec.series.flatMap(s => s.points).concat(spec.reference?.points ?? []);
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]).filter(Number.isFinite);
    const xTicks = spec.xTicks ?? niceTicks(Math.min(...xs), Math.max(...xs));
    const yTicks = niceTicks(spec.yMin ?? 0, spec.yMax ?? Math.max(...ys) * 1.05);
    const x0 = xTicks[0], x1 = xTicks[xTicks.length - 1];
    const y0 = yTicks[0], y1 = yTicks[yTicks.length - 1];
    const sx = x => M.left + (x - x0) / (x1 - x0) * PW;
    const sy = y => M.top + PH - (y - y0) / (y1 - y0) * PH;
    const xf = spec.xFormat ?? (v => v), yf = spec.yFormat ?? (v => v);

    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="${esc(spec.title)}">`);
    out.push(`<title>${esc(spec.title)}</title>`);
    out.push(`<rect width="${W}" height="${H}" fill="${THEME.surface}"/>`);
    out.push(`<text x="${M.left - 40}" y="28" font-size="16" font-weight="700" fill="${THEME.text}">${esc(spec.title)}</text>`);
    if (spec.subtitle) out.push(`<text x="${M.left - 40}" y="48" font-size="12" fill="${THEME.textSecondary}">${esc(spec.subtitle)}</text>`);

    // Legend row above the plot. A single series with no reference line
    // needs no legend: the title already names it.
    let lx = M.left - 40;
    const legend = spec.series.length > 1 || spec.reference;
    if (legend) spec.series.forEach((s, i) => {
        out.push(marker(THEME.markers[i], lx + 5, 70, THEME.series[i]));
        out.push(`<text x="${lx + 15}" y="74" font-size="12" fill="${THEME.text}">${esc(s.name)}</text>`);
        lx += 26 + s.name.length * 6.6;
    });
    if (spec.reference) {
        out.push(`<line x1="${lx}" y1="70" x2="${lx + 18}" y2="70" stroke="${THEME.reference}" stroke-width="1.5" stroke-dasharray="4 3"/>`);
        out.push(`<text x="${lx + 24}" y="74" font-size="12" fill="${THEME.textSecondary}">${esc(spec.reference.name)}</text>`);
    }

    if (spec.band) {
        const bx0 = sx(spec.band.from), bx1 = sx(spec.band.to);
        out.push(`<rect x="${num(bx0)}" y="${M.top}" width="${num(bx1 - bx0)}" height="${PH}" fill="${THEME.band}"/>`);
        out.push(`<text x="${num((bx0 + bx1) / 2)}" y="${M.top + 14}" font-size="11" text-anchor="middle" fill="${THEME.textSecondary}">${esc(spec.band.label)}</text>`);
    }

    // Grid and axes: recessive.
    for (const t of yTicks) {
        out.push(`<line x1="${M.left}" y1="${num(sy(t))}" x2="${M.left + PW}" y2="${num(sy(t))}" stroke="${t === y0 ? THEME.axis : THEME.grid}" stroke-width="1"/>`);
        out.push(`<text x="${M.left - 8}" y="${num(sy(t) + 4)}" font-size="11" text-anchor="end" fill="${THEME.textSecondary}">${esc(yf(t))}</text>`);
    }
    for (const t of xTicks) {
        out.push(`<line x1="${num(sx(t))}" y1="${M.top + PH}" x2="${num(sx(t))}" y2="${M.top + PH + 4}" stroke="${THEME.axis}"/>`);
        out.push(`<text x="${num(sx(t))}" y="${M.top + PH + 18}" font-size="11" text-anchor="middle" fill="${THEME.textSecondary}">${esc(xf(t))}</text>`);
    }
    out.push(`<text x="${M.left + PW / 2}" y="${M.top + PH + 38}" font-size="12" text-anchor="middle" fill="${THEME.textSecondary}">${esc(spec.xLabel)}</text>`);
    out.push(`<text transform="translate(16 ${M.top + PH / 2}) rotate(-90)" font-size="12" text-anchor="middle" fill="${THEME.textSecondary}">${esc(spec.yLabel)}</text>`);

    if (spec.reference) {
        const d = spec.reference.points.map((p, i) => `${i ? "L" : "M"}${num(sx(p[0]))} ${num(sy(p[1]))}`).join("");
        out.push(`<path d="${d}" fill="none" stroke="${THEME.reference}" stroke-width="1.5" stroke-dasharray="4 3"/>`);
    }

    const labels = [];
    spec.series.forEach((s, i) => {
        const pts = s.points.filter(p => Number.isFinite(p[1]));
        const d = pts.map((p, j) => `${j ? "L" : "M"}${num(sx(p[0]))} ${num(sy(p[1]))}`).join("");
        out.push(`<path d="${d}" fill="none" stroke="${THEME.series[i]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
        if (spec.markers !== false) for (const p of pts) out.push(marker(THEME.markers[i], sx(p[0]), sy(p[1]), THEME.series[i]));
        const last = pts[pts.length - 1];
        labels.push({ i, x: sx(last[0]), y: sy(last[1]), text: `${s.name} ${yf(last[1])}` });
    });
    for (const l of spreadLabels(labels)) {
        out.push(marker(THEME.markers[l.i], l.x + 14, l.y, THEME.series[l.i]));
        out.push(`<text x="${num(l.x + 23)}" y="${num(l.y + 4)}" font-size="11" fill="${THEME.text}">${esc(shorten(l.text))}</text>`);
    }

    if (spec.note) out.push(`<text x="${W - 12}" y="${H - 10}" font-size="10" text-anchor="end" fill="${THEME.textSecondary}">${esc(spec.note)}</text>`);
    out.push("</svg>");
    return out.join("\n");
}

// Direct labels live in the right margin; keep them inside it.
const shorten = text => (text.length > 22 ? text.slice(0, 21) + "…" : text);

const pct = v => `${Math.round(v * 100) / 1}%`;
const ms = v => `${Math.round(v)} ms`;

export function figures(results) {
    const figs = {};
    const pts = (rows, x, y) => rows.map(r => [x(r), y(r)]);
    const duration = results.meta?.durationPerRun;
    const note = `10 bots on loopback via the relay, ${duration ?? "?"} s per point`;

    if (results.latency) {
        const r = results.latency;
        figs["fig-latency"] = lineChart({
            title: "Delay seen by players grows with network latency",
            subtitle: "Median ping round trip and median time until the server acknowledges an input",
            xLabel: "Added one-way latency (ms, each direction)", yLabel: "Milliseconds",
            series: [
                { name: "RTT p50", points: pts(r, d => d.latency, d => d.rttP50) },
                { name: "Input→ack p50", points: pts(r, d => d.latency, d => d.ackP50) }
            ],
            reference: { name: "2 × latency", points: pts(r, d => d.latency, d => 2 * d.latency) },
            yFormat: v => `${Math.round(v)}`, note
        });
    }
    if (results.loss) {
        const r = results.loss;
        figs["fig-loss"] = lineChart({
            title: "Measured packet loss matches the loss injected",
            subtitle: "Gaps in snapshot sequence numbers (down) and input sequence numbers (up)",
            xLabel: "Injected UDP loss, each direction", yLabel: "Measured loss",
            series: [
                { name: "Snapshot loss", points: pts(r, d => d.loss, d => d.snapshotLoss) },
                { name: "Input loss", points: pts(r, d => d.loss, d => d.inputLoss) }
            ],
            reference: { name: "Injected", points: pts(r, d => d.loss, d => d.loss) },
            xFormat: pct, yFormat: pct, note
        });
        figs["fig-loss-rtt"] = lineChart({
            title: "Loss leaves the median TCP round trip alone, but not the tail",
            subtitle: "PING/PONG travels over TCP: a lost segment waits for a retransmission (200 ms)",
            xLabel: "Injected loss, each direction", yLabel: "Round-trip time (ms)",
            series: [
                { name: "RTT p50", points: pts(r, d => d.loss, d => d.rttP50) },
                { name: "RTT p95", points: pts(r, d => d.loss, d => d.rttP95) }
            ],
            xFormat: pct, yFormat: v => `${Math.round(v)}`, note
        });
        figs["fig-loss-rate"] = lineChart({
            title: "Snapshots keep arriving as loss rises",
            subtitle: "Snapshots received per second per player; the server sends about 19.4/s",
            xLabel: "Injected UDP loss, each direction", yLabel: "Snapshots per second",
            series: [{ name: "Received", points: pts(r, d => d.loss, d => d.snapshotRate) }],
            yFormat: v => v.toFixed(0), xFormat: pct, note
        });
    }
    if (results.jitter) {
        const r = results.jitter;
        figs["fig-jitter"] = lineChart({
            title: "Jitter reorders snapshots; the stale ones are discarded",
            subtitle: "Share of snapshots arriving after a newer one (100 ms base latency)",
            xLabel: "Jitter (± ms on each packet's delay)", yLabel: "Snapshots discarded as stale",
            series: [{ name: "Stale", points: pts(r, d => d.jitter, d => d.staleShare) }],
            yFormat: pct, note
        });
        figs["fig-jitter-gap"] = lineChart({
            title: "Jitter widens the gaps between usable snapshots",
            subtitle: "95th percentile time between accepted snapshots; the send interval is about 52 ms",
            xLabel: "Jitter (± ms on each packet's delay)", yLabel: "Gap p95 (ms)",
            series: [{ name: "Gap p95", points: pts(r, d => d.jitter, d => d.snapshotGapP95) }],
            yFormat: v => `${Math.round(v)}`, note
        });
    }
    if (results.players) {
        const r = results.players;
        figs["fig-players-bandwidth"] = lineChart({
            title: "Bandwidth per player stays far below the 1 Mbit/s target",
            subtitle: "Downstream per player; grows as more snakes come into each player's view",
            xLabel: "Players connected", yLabel: "kbit/s per player",
            series: [{ name: "Downstream", points: pts(r, d => d.players, d => d.downKbps) }],
            xTicks: r.map(d => d.players), yFormat: v => `${Math.round(v)}`, yMin: 0, note: "loopback, clean network"
        });
        figs["fig-players-tick"] = lineChart({
            title: "Server tick time stays far inside the 33 ms budget",
            subtitle: "Whole tick: simulation plus building and sending every snapshot",
            xLabel: "Players connected", yLabel: "Tick time (ms)",
            series: [
                { name: "Tick p50", points: pts(r, d => d.players, d => d.tickP50) },
                { name: "Tick p99", points: pts(r, d => d.players, d => d.tickP99) }
            ],
            xTicks: r.map(d => d.players), yFormat: v => v.toFixed(1), note: "bots, relay and server share one machine"
        });
    }
    if (results.phases) {
        const { rows, phases } = results.phases;
        const bad = phases[1];
        const band = { from: bad.from, to: bad.to, label: `${bad.latency} ms ±${bad.jitter} ms, ${bad.loss * 100}% loss` };
        const end = phases[2].to;
        const xTicks = niceTicks(0, end, 6);
        // The last sample lands a few ms after the end; pin it to the axis.
        const at = t => Math.min(t, end);
        figs["fig-phases-rate"] = lineChart({
            title: "The game recovers as soon as the network does",
            subtitle: "Snapshots received per second per player, sampled every second",
            xLabel: "Time (s)", yLabel: "Snapshots per second",
            series: [{ name: "Received", points: rows.map(r => [at(r.t), r.snapshotRate]) }],
            band, xTicks, markers: false, yMin: 0, yFormat: v => v.toFixed(0), note: "10 bots"
        });
        figs["fig-phases-rtt"] = lineChart({
            title: "Round-trip time follows the network both ways",
            subtitle: "Mean ping round trip each second",
            xLabel: "Time (s)", yLabel: "RTT (ms)",
            series: [{ name: "RTT", points: rows.map(r => [at(r.t), r.rttMean]) }],
            band, xTicks, markers: false, yFormat: v => `${Math.round(v)}`, note: "10 bots"
        });
    }
    return figs;
}

function main() {
    const results = JSON.parse(readFileSync(DIR + "evaluation/results.json", "utf8"));
    mkdirSync(DIR + "figures", { recursive: true });
    for (const [name, svg] of Object.entries(figures(results))) {
        writeFileSync(DIR + `figures/${name}.svg`, svg + "\n");
        console.log(`docs/report/figures/${name}.svg`);
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    main();
}
