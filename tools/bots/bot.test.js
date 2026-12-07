// Tests for the headless bot (Role 5). Each test starts a real GameServer on
// loopback with OS-chosen ports, so they never clash with a running game.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { Bot, summarize, createRandom } from "./bot.js";
import { parseArgs } from "./run.js";

async function startServer(t, options = {}) {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0, ...options });
    await server.start();
    t.after(() => server.stop());
    return server;
}

async function until(check, ms = 5000) {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error("timed out waiting for condition");
        await sleep(20);
    }
}

test("summarize gives count, mean and percentiles", () => {
    const s = summarize([4, 1, 3, 2, 5]);
    assert.equal(s.count, 5);
    assert.equal(s.mean, 3);
    assert.equal(s.min, 1);
    assert.equal(s.p50, 3);
    assert.equal(s.max, 5);
    assert.equal(summarize([]).mean, null);
});

test("seeded random is repeatable", () => {
    const a = createRandom(42), b = createRandom(42);
    for (let i = 0; i < 5; i++) assert.equal(a(), b());
});

test("parseArgs reads options and rejects unknown ones", () => {
    const args = parseArgs(["--count", "3", "--host", "example", "--quiet"]);
    assert.equal(args.count, 3);
    assert.equal(args.host, "example");
    assert.equal(args.quiet, true);
    assert.throws(() => parseArgs(["--nope", "1"]));
});

test("a bot joins, receives snapshots at about 20 Hz and measures RTT", async (t) => {
    const server = await startServer(t);
    const bot = new Bot({ port: server.tcpPort, name: "probe", pingInterval: 200, seed: 1 });
    t.after(() => bot.close());

    const welcome = await bot.connect();
    assert.match(welcome.playerId, /^player\d+$/);
    assert.equal(server.sessions.size, 1);

    await sleep(1500);
    const m = bot.metrics();
    assert.ok(m.snapshotRate > 15 && m.snapshotRate < 25, `snapshot rate ${m.snapshotRate}`);
    assert.equal(m.snapshotsLost, 0);
    assert.ok(m.rtt.count >= 3);
    assert.ok(m.rtt.p50 < 50, "loopback RTT should be small");
    assert.ok(m.inputAckDelay.count > 0, "acks should cover sent inputs");
    assert.ok(m.downKbps > 0 && m.upKbps > 0);
    // The server agrees on what it received.
    assert.ok(server.stats.inputsAccepted > 0);
});

test("ten bots play at once and the server sees ten sessions", async (t) => {
    const server = await startServer(t);
    const bots = Array.from({ length: 10 }, (_, i) =>
        new Bot({ port: server.tcpPort, name: `b${i}`, seed: i + 1 }));
    t.after(() => bots.forEach(bot => bot.close()));

    await Promise.all(bots.map(bot => bot.connect()));
    assert.equal(server.sessions.size, 10);
    await sleep(1000);
    for (const bot of bots) {
        assert.ok(bot.metrics().snapshots > 10, `${bot.playerId} got few snapshots`);
        // A snake that already crashed is left out of its own snapshot, so
        // check the "alive" flag is reported rather than that it is alive.
        assert.equal(typeof bot.lastSnapshot.alive, "boolean");
    }
});

test("graceful close sends LEAVE and the session is removed at once", async (t) => {
    const server = await startServer(t);
    const bot = new Bot({ port: server.tcpPort });
    await bot.connect();
    assert.equal(server.sessions.size, 1);
    bot.close();
    await until(() => server.sessions.size === 0, 1000);
});

test("a full server refuses the bot with the reason", async (t) => {
    const server = await startServer(t, { maxPlayers: 1 });
    const first = new Bot({ port: server.tcpPort });
    t.after(() => first.close());
    await first.connect();
    const second = new Bot({ port: server.tcpPort });
    await assert.rejects(second.connect(), /server_full/);
});

test("a bot steered into the wall dies, gets DEATH, and respawns", async (t) => {
    const server = await startServer(t);
    const bot = new Bot({ port: server.tcpPort, behavior: "idle" });
    t.after(() => bot.close());
    await bot.connect();
    await until(() => bot.self);

    // Place the snake next to the east wall, facing it.
    const snake = server.simulation.world.snakes.get(bot.playerId);
    snake.x = 1980; snake.y = 1000; snake.heading = 0; snake.targetHeading = 0;
    snake.segments.forEach((segment, i) => { segment.x = snake.x - i * 10; segment.y = snake.y; });
    bot.setOverride({ heading: 0, boost: false });

    await until(() => bot.stats.deaths === 1 && !bot.alive, 3000);
    bot.setOverride(null);
    // Respawn delay is 3 s on the server.
    await until(() => bot.stats.respawns === 1 && bot.alive, 5000);
});
