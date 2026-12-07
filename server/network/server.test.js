// Integration tests over real loopback sockets.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import dgram from "node:dgram";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { GameServer } from "./server.js";
import {
    encode, decode, frame, createFrameReader, PROTOCOL_VERSION, MessageType
} from "../../common/protocol/index.js";
import { RateLimiter } from "./rateLimiter.js";
import { filterState } from "./interest.js";

test("startup logs a friendly message and exits when either port is occupied", async (t) => {
    for (const transport of ["udp", "tcp"]) {
        await t.test(transport, async () => {
            const occupied =
                transport === "udp"
                    ? dgram.createSocket("udp4")
                    : net.createServer();
            if (transport === "udp") occupied.bind(0, "0.0.0.0");
            else occupied.listen(0, "0.0.0.0");
            await once(occupied, "listening");
            try {
                const port = occupied.address().port;
                const { stdout, stderr } = await promisify(execFile)(
                    process.execPath,
                    [fileURLToPath(new URL("./index.js", import.meta.url))],
                    {
                        env: {
                            ...process.env,
                            TCP_PORT: transport === "tcp" ? String(port) : "0",
                            UDP_PORT: transport === "udp" ? String(port) : "0",
                        },
                        timeout: 5000,
                    }
                );
                assert.match(stdout, /Server is already running/);
                assert.ok(stdout.includes(String(port)));
                assert.equal(stderr, "");
            } finally {
                await new Promise((resolve) => occupied.close(resolve));
            }
        });
    }
});

async function startServer(t, options = {}) {
    const server = new GameServer({
        host: "127.0.0.1",
        tcpPort: 0,
        udpPort: 0,
        ...options,
    });
    await server.start();
    t.after(() => server.stop());
    return server;
}

async function connect(t, server, name) {
    const socket = net.connect(server.tcpPort, "127.0.0.1");
    const udp = dgram.createSocket("udp4");
    const messages = [];
    const snapshots = [];
    socket.on(
        "data",
        createFrameReader(
            (m) => messages.push(m),
            () => {}
        )
    );
    socket.on("error", () => {});
    udp.on("message", (data) => snapshots.push(decode(data)));
    t.after(() => {
        socket.destroy();
        udp.close();
    });
    await once(socket, "connect");
    socket.write(frame({ type: "join", name }));
    await until(() => messages.length > 0);
    const welcome = messages[0];
    const input = (seq, extra = {}) =>
        udp.send(
            encode({
                type: "input",
                token: welcome.token,
                heading: 1,
                boost: false,
                seq,
                ...extra,
            }),
            server.udpPort,
            "127.0.0.1"
        );
    return { socket, messages, snapshots, welcome, input };
}

async function until(condition, ms = 2000) {
    const end = Date.now() + ms;
    while (!condition()) {
        assert.ok(Date.now() < end, "timed out");
        await sleep(5);
    }
}

test("join, input, then snapshots that ack the input", async (t) => {
    const server = await startServer(t);
    const client = await connect(t, server);
    assert.equal(client.welcome.type, "welcome");
    client.input(7);
    await until(() => client.snapshots.some((s) => s.ack === 7));
    assert.ok(
        client.snapshots[0].snakes.some((s) => s.id === client.welcome.playerId)
    );
});

test("stale, duplicate and forged inputs are dropped", async (t) => {
    const server = await startServer(t);
    const client = await connect(t, server);
    client.input(5);
    await until(() => server.stats.inputsAccepted === 1);
    client.input(5);
    client.input(4);
    client.input(9, { token: "ffffffffffffffff" });
    await until(() => server.stats.inputsRejected === 2);
    assert.equal(server.stats.inputsAccepted, 1);
});

test("input floods are rate limited", async (t) => {
    const server = await startServer(t, { inputRate: 1, inputBurst: 3 });
    const client = await connect(t, server);
    for (let i = 0; i < 20; i++) client.input(i);
    await until(() => server.stats.inputsRateLimited > 0);
    assert.ok(server.stats.inputsAccepted <= 4);
});

test("ping is answered with the same timestamp", async (t) => {
    const client = await connect(t, await startServer(t));
    client.socket.write(frame({ type: "ping", time: 123 }));
    await until(() =>
        client.messages.some((m) => m.type === "pong" && m.time === 123)
    );
});

test("silent clients time out and are removed", async (t) => {
    const server = await startServer(t, { timeoutMs: 150 });
    await connect(t, server);
    await until(() => server.sessions.size === 0);
    assert.equal(server.simulation.world.snakes.size, 0);
    assert.equal(server.stats.timeouts, 1);
});

test("abrupt disconnect and leave both clean up", async (t) => {
    const server = await startServer(t);
    const a = await connect(t, server);
    const b = await connect(t, server);
    a.socket.destroy();
    b.socket.write(frame({ type: "leave" }));
    await until(() => server.sessions.size === 0);
    assert.equal(server.simulation.world.snakes.size, 0);
});

test("a full server refuses the join", async (t) => {
    const server = await startServer(t, { maxPlayers: 1 });
    await connect(t, server);
    const second = await connect(t, server);
    assert.deepEqual(second.welcome, {
        type: "join_error",
        reason: "server_full",
    });
});

test("malformed and oversized data does not crash the server", async (t) => {
    const server = await startServer(t);
    const bad = net.connect(server.tcpPort, "127.0.0.1");
    bad.on("error", () => {});
    bad.write("x".repeat(10000));
    bad.resume();
    await once(bad, "close");
    const client = await connect(t, server);

    // junk datagrams are dropped before any session lookup
    const junk = dgram.createSocket("udp4");
    t.after(() => junk.close());
    junk.send(Buffer.from("garbage"), server.udpPort, "127.0.0.1");
    junk.send(Buffer.alloc(600), server.udpPort, "127.0.0.1");

    // a well-formed input with a NaN heading decodes, then the simulation rejects it
    const nan = encode({ type: "input", token: client.welcome.token, heading: 0, boost: false, seq: 1 });
    nan.writeFloatBE(NaN, 14);
    junk.send(nan, server.udpPort, "127.0.0.1");
    await until(() => server.stats.inputsRejected === 1);
    assert.equal(server.stats.inputsAccepted, 0);
});

test("a client speaking another protocol version is told why it was refused", async (t) => {
    const server = await startServer(t);
    const socket = net.connect(server.tcpPort, "127.0.0.1");
    const messages = [];
    socket.on("data", createFrameReader((m) => messages.push(m), () => {}));
    t.after(() => socket.destroy());
    await once(socket, "connect");
    socket.write(Buffer.from([0, 2, PROTOCOL_VERSION + 1, MessageType.JOIN]));
    await until(() => messages.length > 0);
    assert.deepEqual(messages[0], { type: "join_error", reason: "bad_version" });
    assert.equal(server.sessions.size, 0);
});

test("snapshots carry consecutive sequence numbers and input loss is counted", async (t) => {
    const server = await startServer(t);
    const client = await connect(t, server);
    client.input(1);
    client.input(4);   // 2 and 3 "lost"
    await until(() => client.snapshots.length >= 3);
    const seqs = client.snapshots.map((s) => s.seq);
    assert.deepEqual(seqs, seqs.map((_, i) => seqs[0] + i));
    assert.equal(server.stats.inputsLost, 2);
});

test("players see each other's names, cleaned up", async (t) => {
    const server = await startServer(t, { viewRadius: 100000 });
    const join = async (name) => {
        const client = await connect(t, server, name);
        client.input(1);
        return client;
    };
    const ada = await join("Ada");
    const messy = await join("  \u202e\x07Bo   b\u00e9 " + "x".repeat(40));
    await until(() => ada.snapshots.some((s) => s.snakes.length === 2));
    const latest = ada.snapshots.at(-1);
    const nameOf = (id) => latest.snakes.find((s) => s.id === id).name;
    assert.equal(nameOf(ada.welcome.playerId), "Ada");
    assert.equal(nameOf(messy.welcome.playerId), "Bo b " + "x".repeat(11));
    assert.deepEqual(
        latest.leaderboard.map((e) => e.name).sort(),
        ["Ada", "Bo b " + "x".repeat(11)]
    );
});

test("rate limiter refills over time", () => {
    let now = 0;
    const limiter = new RateLimiter(10, 1, () => now);
    assert.equal(limiter.allow(), true);
    assert.equal(limiter.allow(), false);
    now = 100;
    assert.equal(limiter.allow(), true);
});

test("interest filter keeps a long snake whose body is in view", () => {
    const snake = {
        id: "b",
        alive: true,
        segments: [
            { x: 900, y: 0 },
            { x: 50, y: 0 },
        ],
    };
    const view = filterState(
        {
            snakes: [snake],
            pellets: [
                { x: 10, y: 0 },
                { x: 800, y: 0 },
            ],
        },
        "a",
        { x: 0, y: 0 },
        100
    );
    assert.equal(view.snakes.length, 1);
    assert.equal(view.pellets.length, 1);
});
