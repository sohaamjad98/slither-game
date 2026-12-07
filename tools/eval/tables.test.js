// Tests for the results-table writer (Role 5).
import test from "node:test";
import assert from "node:assert/strict";
import { tables } from "./tables.js";

const row = extra => ({
    players: 10, latency: 0, jitter: 0, loss: 0, snapshotRate: 19.5, snapshotLoss: 0, inputLoss: 0,
    staleShare: 0, snapshotGapP95: 70, rttP50: 3, rttP95: 5, ackP50: 37, downKbps: 1234.4, upKbps: 4.9,
    snapshotBytes: 1500, largestSnapshot: 6457, tickRate: 29.6, tickP50: 0.8, tickP99: 1.2, tickMax: 2,
    ...extra
});

test("one numbered table per sweep, with matching column counts", () => {
    const md = tables({
        latency: [row({ latency: 0 }), row({ latency: 50 })],
        loss: [row({ loss: 0.05, snapshotLoss: 0.052 })],
        jitter: [row({ jitter: 25, staleShare: 0.028 })],
        players: [row({ players: 32 })]
    }, 6);
    for (const n of [6, 7, 8, 9]) assert.match(md, new RegExp(`\\*Table ${n}\\. `));
    for (const block of md.split(/\n\n/).filter(b => b.startsWith("|"))) {
        const counts = block.split("\n").map(line => line.split("|").length);
        assert.ok(counts.every(c => c === counts[0]), "every row has the header's column count");
    }
    assert.match(md, /\| 5\.0 \| /, "loss shown as a percentage");
    assert.match(md, /\| 1,234 \|/, "large numbers get separators");
    assert.match(md, /\| 6,457 \|/);
    assert.doesNotMatch(md, /Snapshot loss %[^\n]*\n[^\n]*\n\| 0 \|/, "latency table has no loss columns");
});

test("missing values print as a dash, not NaN", () => {
    const md = tables({ latency: [row({ rttP95: null, ackP50: undefined })] });
    assert.doesNotMatch(md, /NaN|null|undefined/);
    assert.match(md, /–/);
});
