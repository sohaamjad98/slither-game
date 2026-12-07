// Tests for the metrics harness (Role 5).
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { Bot } from "../bots/bot.js";
import { instrumentServer, aggregate, TimeSeries } from "./metrics.js";
import { runScenario, parseArgs, describe } from "./scenario.js";

async function startServer(t) {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0 });
    await server.start();
    t.after(() => server.stop());
    return server;
}

test("instrumentServer times ticks without changing what the server does", async (t) => {
    const server = await startServer(t);
    const originalTick = server.simulation.tick;
    const instrument = instrumentServer(server);
    const bot = new Bot({ port: server.tcpPort });
    t.after(() => bot.close());
    await bot.connect();
    await sleep(600);

    const s = instrument.summary();
    assert.ok(s.ticks >= 10, `ticks ${s.ticks}`);
    assert.ok(s.tickMs.mean > 0 && s.tickMs.mean < s.tickBudgetMs);
    assert.equal(instrument.samples.snapshotMs.length, s.ticks, "handleTick runs once per tick");
    // The wrapped server still sends snapshots and counts them.
    assert.ok(bot.metrics().snapshots > 5);
    assert.ok(server.stats.snapshotsSent > 5);

    instrument.restore();
    assert.equal(server.simulation.tick, originalTick);
    assert.equal(Object.hasOwn(server, "handleTick"), false, "restore leaves the prototype method");
});

test("aggregate pools latency samples and sums events", () => {
    const fake = (rtt, snapshots, missing, deaths) => ({
        stats: { rtt, inputAckDelay: [], snapshotArrivals: [0, 50, 100] },
        metrics: () => ({ snapshotRate: 20, snapshots, snapshotsLost: missing, snapshotsStale: 0,
            downKbps: 200, upKbps: 5, deaths, respawns: 0, pelletsEaten: 1 })
    });
    const row = aggregate([fake([10, 20], 90, 10, 1), fake([30], 100, 0, 2)]);
    assert.equal(row.players, 2);
    assert.equal(row.rtt.count, 3);
    assert.equal(row.rtt.mean, 20);
    assert.equal(row.snapshotLoss, 10 / 200);
    assert.equal(row.deaths, 3);
    assert.equal(row.snapshotInterval.mean, 50);
});

test("TimeSeries records one row per interval and writes CSV", async (t) => {
    const server = await startServer(t);
    const instrument = instrumentServer(server);
    const bots = [new Bot({ port: server.tcpPort, pingInterval: 100 })];
    t.after(() => bots.forEach(b => b.close()));
    await bots[0].connect();

    const series = new TimeSeries({ bots, server, instrument, intervalMs: 250 });
    series.start();
    await sleep(1100);
    series.stop();

    assert.ok(series.rows.length >= 3);
    const row = series.rows.at(-1);
    assert.equal(row.players, 1);
    assert.equal(row.sessions, 1);
    assert.ok(row.snapshotRate > 10 && row.snapshotRate < 30, `rate ${row.snapshotRate}`);
    assert.ok(row.tickRate > 20);
    const csv = series.toCsv().trim().split("\n");
    assert.equal(csv[0], "t,players,sessions,snapshotRate,snapshotLoss,rttMean,downKbps,tickRate,tickMsMax");
    assert.equal(csv.length, series.rows.length + 1);
});

test("runScenario measures a short impaired run and cleans up", async () => {
    const result = await runScenario({ players: 3, latency: 20, loss: 0.1, duration: 1.5, warmup: 0.5 });
    assert.equal(result.conditions.players, 3);
    assert.equal(result.server.sessions, 3);
    assert.ok(result.clients.rtt.p50 >= 38, `rtt ${result.clients.rtt.p50}`);
    assert.ok(result.clients.snapshotLoss > 0);
    assert.ok(result.relay.udpDownDropped > 0);
    assert.ok(result.server.ticks > 30);
    assert.match(describe(result), /players 3, latency 20 ms/);
});

test("scenario parseArgs", () => {
    const args = parseArgs(["--players", "5", "--out", "x.json"]);
    assert.equal(args.players, 5);
    assert.equal(args.out, "x.json");
    assert.throws(() => parseArgs(["--bogus", "1"]));
});
