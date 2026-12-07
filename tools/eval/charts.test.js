// Tests for the figure renderer (Role 5).
import test from "node:test";
import assert from "node:assert/strict";
import { niceTicks, lineChart, figures } from "./charts.js";
import { SWEEPS } from "./experiments.js";

test("niceTicks covers the range with round steps", () => {
    assert.deepEqual(niceTicks(0, 200), [0, 50, 100, 150, 200]);
    assert.deepEqual(niceTicks(0, 0.3), [0, 0.1, 0.2, 0.3]);
    const t = niceTicks(0, 23);
    assert.equal(t[0], 0);
    assert.ok(t[t.length - 1] >= 23);
});

test("lineChart draws every series, labels it directly, and escapes text", () => {
    const svg = lineChart({
        title: "A <b> & c", xLabel: "x", yLabel: "y",
        series: [{ name: "one", points: [[0, 1], [1, 2]] }, { name: "two", points: [[0, 2], [1, 3]] }],
        reference: { name: "ideal", points: [[0, 0], [1, 1]] }
    });
    assert.match(svg, /^<svg /);
    assert.match(svg, /A &lt;b&gt; &amp; c/);
    assert.equal((svg.match(/stroke-width="2" stroke-linejoin/g) ?? []).length, 2, "one line per series");
    assert.match(svg, /stroke-dasharray/, "reference is dashed");
    assert.match(svg, />one 2</);
    assert.match(svg, />two 3</);
    assert.doesNotMatch(svg, /NaN/);
});

test("a single series gets no legend box", () => {
    const svg = lineChart({ title: "t", xLabel: "x", yLabel: "y", series: [{ name: "solo", points: [[0, 1], [1, 2]] }] });
    assert.equal((svg.match(/>solo</g) ?? []).length, 0, "only the direct label names it");
    assert.match(svg, />solo 2</);
});

test("figures() builds every chart from a results file", () => {
    const fake = (sweep, point) => ({
        sweep, players: 10, latency: 0, jitter: 0, loss: 0, ...point,
        snapshotRate: 19, snapshotLoss: point.loss ?? 0, staleShare: 0, snapshotGapP95: 60,
        rttP50: 3, rttP95: 5, ackP50: 37, ackP95: 40, inputLoss: point.loss ?? 0,
        downKbps: 200, tickP50: 0.5, tickP99: 1
    });
    const results = { meta: { durationPerRun: 15 } };
    for (const [sweep, points] of Object.entries(SWEEPS)) results[sweep] = points.map(p => fake(sweep, p));
    results.phases = {
        phases: [{ from: 0, to: 10 }, { from: 10, to: 20, latency: 100, jitter: 20, loss: 0.1 }, { from: 20, to: 30 }],
        rows: Array.from({ length: 30 }, (_, i) => ({ t: i + 1, snapshotRate: 19, rttMean: i > 10 && i < 20 ? 200 : 3 }))
    };
    const figs = figures(results);
    assert.deepEqual(Object.keys(figs).sort(), [
        "fig-jitter", "fig-jitter-gap", "fig-latency", "fig-loss", "fig-loss-rate", "fig-loss-rtt",
        "fig-phases-rate", "fig-phases-rtt", "fig-players-bandwidth", "fig-players-tick"
    ]);
    for (const svg of Object.values(figs)) assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
});
