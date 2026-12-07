// Tests for the impairment relay (Role 5): it must be transparent with no
// impairment, add the configured delay, drop the configured share of UDP,
// reorder UDP under jitter, and never reorder TCP.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { frame, createFrameReader } from "../../common/protocol/index.js";
import { Bot } from "../bots/bot.js";
import { ImpairmentRelay } from "./relay.js";
import { parseArgs } from "./run.js";

async function setup(t, conditions = {}) {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0 });
    await server.start();
    const relay = new ImpairmentRelay({ serverTcpPort: server.tcpPort, seed: 7, ...conditions });
    await relay.start();
    t.after(async () => {
        await relay.stop();
        await server.stop();
    });
    return { server, relay };
}

async function botThrough(t, relay, options = {}) {
    const bot = new Bot({ port: relay.tcpPort, seed: 3, ...options });
    t.after(() => bot.close());
    await bot.connect();
    return bot;
}

async function until(check, ms = 5000) {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error("timed out waiting for condition");
        await sleep(20);
    }
}

test("parseArgs splits the server address", () => {
    const args = parseArgs(["--server", "10.0.0.2:4100", "--loss", "0.1"]);
    assert.equal(args.serverHost, "10.0.0.2");
    assert.equal(args.serverTcpPort, 4100);
    assert.equal(args.loss, 0.1);
});

test("conditions outside their range are refused", () => {
    const relay = new ImpairmentRelay();
    assert.throws(() => relay.setConditions({ loss: 1.5 }), RangeError);
    assert.throws(() => relay.setConditions({ latency: -1 }), RangeError);
    assert.throws(() => relay.setConditions({ jitter: NaN }), RangeError);
});

test("with no impairment the relay is transparent", async (t) => {
    const { server, relay } = await setup(t);
    const bot = await botThrough(t, relay, { pingInterval: 100 });

    assert.equal(bot.welcome.udpPort, relay.udpPort, "WELCOME must point UDP at the relay");
    assert.equal(relay.serverUdpPort, server.udpPort);
    assert.equal(server.sessions.size, 1);

    await sleep(1500);
    const m = bot.metrics();
    assert.ok(m.snapshotRate > 15, `snapshot rate ${m.snapshotRate}`);
    assert.equal(m.snapshotsLost, 0);
    assert.ok(m.rtt.p50 < 20, `rtt ${m.rtt.p50}`);
    assert.equal(relay.stats.udpUpDropped + relay.stats.udpDownDropped, 0);

    // LEAVE goes through the relay and the server removes the player at once.
    bot.close();
    await until(() => server.sessions.size === 0, 1000);
});

test("latency adds about twice the one-way delay to RTT", async (t) => {
    const { relay } = await setup(t, { latency: 40 });
    const bot = await botThrough(t, relay, { pingInterval: 100 });
    await sleep(1500);
    const { rtt, inputAckDelay } = bot.metrics();
    assert.ok(rtt.p50 >= 78 && rtt.p50 < 120, `rtt p50 ${rtt.p50}`);
    // Input must go up and the ack come down: at least the same 80 ms.
    assert.ok(inputAckDelay.p50 >= 78, `input ack p50 ${inputAckDelay.p50}`);
});

test("loss drops about that share of UDP in each direction", async (t) => {
    const { server, relay } = await setup(t, { loss: 0.25 });
    const bot = await botThrough(t, relay);
    await sleep(3000);
    const m = bot.metrics();
    assert.ok(m.snapshotLoss > 0.12 && m.snapshotLoss < 0.38, `snapshot loss ${m.snapshotLoss}`);
    const s = relay.stats;
    const upLoss = s.udpUpDropped / (s.udpUp + s.udpUpDropped);
    assert.ok(upLoss > 0.12 && upLoss < 0.38, `input loss ${upLoss}`);
    // The server's own loss counter sees the same gaps.
    assert.ok(server.stats.inputsLost > 0);
    // The game still runs: the session is alive and snapshots arrive.
    assert.equal(server.sessions.size, 1);
    assert.ok(m.snapshots > 20);
});

test("jitter reorders UDP; stale snapshots are discarded by sequence number", async (t) => {
    const { relay } = await setup(t, { latency: 60, jitter: 50 });
    const bot = await botThrough(t, relay);
    await sleep(3000);
    const m = bot.metrics();
    assert.ok(m.snapshotsStale > 0, "jitter larger than the 50 ms snapshot gap must reorder");
    assert.ok(m.snapshots > 20);
});

test("TCP is never reordered, even with heavy jitter and loss", async (t) => {
    const { relay } = await setup(t, { latency: 30, jitter: 30, loss: 0.3 });
    const socket = net.connect(relay.tcpPort, "127.0.0.1");
    t.after(() => socket.destroy());
    const pongs = [];
    socket.on("data", createFrameReader(m => { if (m.type === "pong") pongs.push(m.time); }, () => {}));
    await once(socket, "connect");
    socket.write(frame({ type: "join", name: "order" }));
    await sleep(200);
    // Separate writes, so the relay sees (and jitters) separate chunks.
    for (let i = 0; i < 40; i++) {
        socket.write(frame({ type: "ping", time: i }));
        await sleep(5);
    }
    await until(() => pongs.length === 40, 8000);
    assert.deepEqual(pongs, Array.from({ length: 40 }, (_, i) => i));
    assert.ok(relay.stats.tcpChunksDelayedAsLost > 0, "loss should have delayed some TCP chunks");
});

test("conditions can change while a client is connected", async (t) => {
    const { relay } = await setup(t);
    const bot = await botThrough(t, relay, { pingInterval: 100 });
    await sleep(800);
    const before = bot.metrics().rtt.p50;
    relay.setConditions({ latency: 50 });
    bot.resetMetrics();
    await sleep(1200);
    const after = bot.metrics().rtt.p50;
    assert.ok(after - before >= 90, `rtt went from ${before} to ${after}`);
});
