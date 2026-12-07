// System tests (Role 5): the whole game, ten players, real sockets.
//
// The networking tests in server/network check one client at a time against
// the protocol. These check what the players experience together: that one
// player's action is seen by the others (join, eat, die, respawn, leave), and
// that the game survives failures (a client process killed, a client that
// hangs, the server stopping, and a lossy, jittery network).
//
// To make game events happen on cue, a test moves snakes directly in the
// server's world (as the desktop test does). Bots then hold a fixed heading
// with setOverride(), so the server keeps the snake where the test put it.

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "../../server/network/server.js";
import { Bot } from "../bots/bot.js";
import { ImpairmentRelay } from "../netem/relay.js";

const BOT_CLI = fileURLToPath(new URL("../bots/run.js", import.meta.url));

async function startServer(t, options = {}) {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0, ...options });
    await server.start();
    t.after(() => server.stop());
    return server;
}

async function joinBots(t, port, count, options = {}) {
    const bots = [];
    t.after(() => bots.forEach(bot => bot.close()));
    for (let i = 0; i < count; i++) {
        const bot = new Bot({ port, name: `p${i + 1}`, behavior: "idle", seed: i + 1, ...options });
        bots.push(bot);
        await bot.connect();
    }
    return bots;
}

async function until(check, ms = 5000, what = "condition") {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
        await sleep(20);
    }
}

// Puts a bot's snake at (x, y) as a straight line behind its head, and makes
// the bot keep sending that heading.
function place(server, bot, x, y, heading) {
    const snake = server.simulation.world.snakes.get(bot.playerId);
    snake.x = x; snake.y = y; snake.heading = heading; snake.targetHeading = heading;
    snake.segments.forEach((segment, i) => {
        segment.x = x - Math.cos(heading) * i * 10;
        segment.y = y - Math.sin(heading) * i * 10;
    });
    bot.setOverride({ heading, boost: false });
    return snake;
}

// Ten parallel snakes, 40 units apart, all heading east: close enough that
// everyone is in everyone's view, far enough apart not to collide.
function lineUp(server, bots) {
    bots.forEach((bot, i) => place(server, bot, 700, 800 + i * 40, 0));
}

// ---- functionality ---------------------------------------------------------

test("F1 ten players join and each sees the other nine by name", async (t) => {
    const server = await startServer(t);
    const bots = await joinBots(t, server.tcpPort, 10);
    assert.equal(server.sessions.size, 10);
    assert.equal(new Set(bots.map(b => b.playerId)).size, 10, "player ids are unique");

    lineUp(server, bots);
    await sleep(300);
    for (const bot of bots) {
        const others = bot.lastSnapshot.snakes.filter(s => s.id !== bot.playerId);
        assert.equal(others.length, 9, `${bot.playerId} sees ${others.length} others`);
        const names = new Set(others.map(s => s.name));
        for (const other of bots) {
            if (other !== bot) assert.ok(names.has(other.options.name), `missing name ${other.options.name}`);
        }
        assert.equal(bot.lastSnapshot.leaderboard.length, 10);
    }
});

test("F2 steering: the heading a player sends is applied and acknowledged", async (t) => {
    const server = await startServer(t);
    const [bot] = await joinBots(t, server.tcpPort, 1);
    place(server, bot, 1000, 1000, 0);
    bot.setOverride({ heading: Math.PI / 2, boost: false });   // turn to face +y

    await until(() => Math.abs((bot.self?.heading ?? 0) - Math.PI / 2) < 0.05, 3000, "snake to turn");
    // The snapshot's ack covers an input we sent with that heading.
    assert.ok(bot.lastSnapshot.ack > 0 && bot.lastSnapshot.ack <= bot.inputSeq);
    const before = bot.self.y;
    await sleep(500);
    assert.ok(bot.self.y > before + 30, "snake moves along the new heading");
});

test("F3 eating: a pellet is eaten, the score rises, and a watcher sees it vanish", async (t) => {
    const server = await startServer(t);
    const [eater, watcher] = await joinBots(t, server.tcpPort, 2);
    place(server, eater, 1000, 1000, 0);
    place(server, watcher, 1000, 1150, 0);
    const pellet = server.simulation.world.spawnPellet(1040, 1000, 1);

    const seen = () => watcher.lastSnapshot?.pellets.some(p => p.id === pellet.id);
    await until(seen, 1000, "watcher to see the pellet");
    const before = eater.self.score;
    await until(() => eater.self.score > before, 2000, "score to rise");
    await until(() => !seen(), 1000, "pellet to vanish for the watcher");
    assert.ok(eater.stats.pelletsEaten >= 1);
});

test("F4+F5 dying and respawning are seen by everyone", async (t) => {
    const server = await startServer(t);
    const [victim, wall, ...watchers] = await joinBots(t, server.tcpPort, 10);

    // `wall` runs east along y = 1000; `victim` comes up from below into its body.
    place(server, wall, 1000, 1000, 0);
    place(server, victim, 960, 1030, -Math.PI / 2);
    watchers.forEach((bot, i) => place(server, bot, 700, 1150 + i * 40, 0));
    const killedAt = performance.now();
    const deadSnake = server.simulation.world.snakes.get(victim.playerId);

    await until(() => victim.stats.deaths === 1, 2000, "DEATH over TCP");
    assert.equal(victim.alive, false);
    assert.ok(wall.alive, "the snake that was hit survives");
    // Every other player learns of the death from the snapshot's death list.
    for (const bot of [wall, ...watchers]) {
        await until(() => bot.lastSnapshot.deaths.includes(victim.playerId) ||
            !bot.lastSnapshot.snakes.some(s => s.id === victim.playerId), 1000, "watchers to see the death");
    }
    // The dead snake drops pellets near where it died.
    const dropped = wall.lastSnapshot.pellets.filter(p => Math.hypot(p.x - 960, p.y - 1030) < 150);
    assert.ok(dropped.length > 0, "death pellets near the body");

    // Respawn is automatic after the server's 3 s delay.
    await until(() => victim.alive, 5000, "respawn");
    const respawnSeconds = (performance.now() - killedAt) / 1000;
    assert.ok(respawnSeconds > 2.5 && respawnSeconds < 4.5, `respawn after ${respawnSeconds.toFixed(2)} s`);
    assert.equal(victim.stats.respawns, 1);
    // Respawn makes a brand-new snake (score 0, initial length) at a safe
    // spot. Its score is not checked here: it may legitimately eat a pellet
    // in the same tick it appears, before any snapshot shows it.
    const reborn = server.simulation.world.snakes.get(victim.playerId);
    assert.notEqual(reborn, deadSnake, "a new snake replaces the dead one");
    assert.ok(Math.hypot(victim.self.x - 960, victim.self.y - 1030) > 30, "respawned away from the crash");
    assert.equal(server.sessions.size, 10);
});

test("F6 leaving: a player who leaves disappears for the others at once", async (t) => {
    const server = await startServer(t);
    const bots = await joinBots(t, server.tcpPort, 3);
    lineUp(server, bots);
    await sleep(200);
    const [leaver, a, b] = bots;
    assert.ok(a.lastSnapshot.snakes.some(s => s.id === leaver.playerId));

    leaver.close();   // sends LEAVE
    await until(() => server.sessions.size === 2, 500, "session removal");
    await sleep(150);
    for (const bot of [a, b]) {
        assert.ok(!bot.lastSnapshot.snakes.some(s => s.id === leaver.playerId));
        assert.ok(!bot.lastSnapshot.leaderboard.some(e => e.id === leaver.playerId));
    }
});

// ---- robustness ------------------------------------------------------------

// Snapshot count of each bot over `ms`, to show the others are unaffected.
async function ratesOver(bots, ms) {
    bots.forEach(bot => bot.resetMetrics());
    await sleep(ms);
    return bots.map(bot => bot.metrics().snapshotRate);
}

test("R1 a client process killed mid-game is removed; the other nine play on", async (t) => {
    const server = await startServer(t);
    const bots = await joinBots(t, server.tcpPort, 9, { behavior: "seek" });

    const child = spawn(process.execPath, [BOT_CLI, "--count", "1", "--port", String(server.tcpPort), "--quiet"],
        { stdio: "ignore" });
    t.after(() => child.kill("SIGKILL"));
    await until(() => server.sessions.size === 10, 5000, "the child bot to join");

    // SIGKILL: no LEAVE, no cleanup code runs. The OS closes the TCP socket,
    // so the server should notice through the connection closing.
    const killedAt = performance.now();
    child.kill("SIGKILL");
    await until(() => server.sessions.size === 9, server.options.timeoutMs + 2000, "the killed session to go");
    const removalMs = performance.now() - killedAt;
    t.diagnostic(`killed client removed after ${removalMs.toFixed(0)} ms`);

    const rates = await ratesOver(bots, 1000);
    for (const rate of rates) assert.ok(rate > 15, `survivor rate ${rate}`);
});

test("R2 a hung client (sockets open, nothing sent) times out after 5 s", async (t) => {
    const server = await startServer(t);
    const [hung, ...others] = await joinBots(t, server.tcpPort, 4);
    let disconnected = false;
    hung.on("disconnect", () => { disconnected = true; });

    // Freeze the bot as if its process stopped responding: timers stop,
    // but the TCP connection is still open, so only the timeout can catch it.
    clearInterval(hung.inputTimer);
    clearInterval(hung.pingTimer);
    const frozenAt = performance.now();

    await until(() => server.sessions.size === 3, server.options.timeoutMs + 2500, "timeout");
    const seconds = (performance.now() - frozenAt) / 1000;
    t.diagnostic(`hung client removed after ${seconds.toFixed(2)} s`);
    assert.ok(seconds >= 4.5 && seconds < 7, `removed after ${seconds} s`);
    assert.ok(server.stats.timeouts >= 1);
    await until(() => disconnected, 1000, "the server to close the hung client's TCP");
    for (const rate of await ratesOver(others, 800)) assert.ok(rate > 15);
});

test("R3 ten players under 20% loss and ±30 ms jitter: nobody is dropped and deaths still arrive", async (t) => {
    const server = await startServer(t);
    const relay = new ImpairmentRelay({ serverTcpPort: server.tcpPort, latency: 50, jitter: 30, loss: 0.2, seed: 5 });
    await relay.start();
    t.after(() => relay.stop());
    const bots = await joinBots(t, relay.tcpPort, 10, { behavior: "seek", joinTimeout: 8000 });

    bots.forEach(bot => bot.resetMetrics());
    await sleep(4000);
    assert.equal(server.sessions.size, 10, "loss must not cause false timeouts");
    assert.equal(server.stats.timeouts, 0);
    for (const bot of bots) {
        const m = bot.metrics();
        assert.ok(m.snapshotRate > 11, `${bot.playerId} rate ${m.snapshotRate}`);
        assert.ok(m.snapshotLoss > 0.08 && m.snapshotLoss < 0.35, `${bot.playerId} loss ${m.snapshotLoss}`);
    }

    // A death is reported over TCP, so loss delays it but cannot lose it.
    const victim = bots[0];
    const deathsBefore = victim.stats.deaths;
    victim.setOverride({ heading: 0, boost: false });
    // Respawning creates a new Snake object, so look it up each time.
    const snake = () => server.simulation.world.snakes.get(victim.playerId);
    await until(() => snake().alive, 5000, "victim alive");
    place(server, victim, 1985, 1000, 0);
    await until(() => victim.stats.deaths > deathsBefore, 3000, "DEATH through the lossy relay");
});

test("R4 the server stopping is noticed by every client", async (t) => {
    const server = new GameServer({ host: "127.0.0.1", tcpPort: 0, udpPort: 0 });
    await server.start();
    const bots = await joinBots(t, server.tcpPort, 5);
    let disconnects = 0;
    bots.forEach(bot => bot.on("disconnect", () => disconnects++));
    await server.stop();
    await until(() => disconnects === 5, 2000, "all clients to notice");
});

test("R5 a crashed player can rejoin at once and gets a fresh identity", async (t) => {
    const server = await startServer(t);
    const [first] = await joinBots(t, server.tcpPort, 1);
    const oldId = first.playerId;
    first.close({ graceful: false });
    const [again] = await joinBots(t, server.tcpPort, 1);
    assert.notEqual(again.playerId, oldId, "ids are never reused, so stale packets cannot hit the new player");
    await until(() => server.sessions.size === 1, 1000, "old session cleanup");
    await sleep(300);
    assert.ok(again.metrics().snapshots > 3);
});
