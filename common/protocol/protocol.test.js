import test from "node:test";
import assert from "node:assert/strict";
import {
    encode, decode, frame, createFrameReader, SequenceWindow,
    PROTOCOL_VERSION, MessageType, MAX_DATAGRAM
} from "./index.js";

const token = "0123456789abcdef";

const snapshot = {
    type: "snapshot", seq: 7, tick: 1234, ack: -1, alive: true,
    snakes: [{
        id: "player3", name: "Ada", x: 500.5, y: 20, heading: 1.5, score: 4, alive: true, boosting: true,
        segments: [{ x: 500.5, y: 20 }, { x: 490, y: 20 }]
    }],
    pellets: [{ id: "pellet99", x: 1, y: 2, value: 1 }, { id: "bot-x", x: 3, y: 4, value: 2 }],
    leaderboard: [{ id: "player3", name: "Ada", score: 4 }],
    deaths: ["player1", "player007"]
};

test("every message round-trips", () => {
    const messages = [
        { type: "welcome", playerId: "player12", token, udpPort: 4001, tickRate: 30, snapshotRate: 20, width: 2000, height: 1500 },
        { type: "join_error", reason: "server_full" },
        { type: "join_error", reason: "no_spawn_space" },
        { type: "input", token, seq: 42, heading: 1.25, boost: true },
        snapshot,
        { type: "ping", time: 1234.5678 },
        { type: "pong", time: 1234.5678 },
        { type: "death", tick: 99 },
        { type: "leave" },
        { type: "join", version: PROTOCOL_VERSION, name: "Ada Lovelace" },
        { type: "join", version: PROTOCOL_VERSION, name: "" }
    ];
    for (const message of messages) {
        assert.deepEqual(decode(encode(message)), message, message.type);
    }
});

test("the byte layout matches PROTOCOL.md", () => {
    assert.deepEqual([...encode({ type: "join", name: "ab" })], [PROTOCOL_VERSION, MessageType.JOIN, 2, 97, 98]);
    assert.deepEqual([...encode({ type: "join" })], [PROTOCOL_VERSION, MessageType.JOIN, 0]);
    const input = encode({ type: "input", token, seq: 1, heading: 0, boost: true });
    assert.equal(input.length, 19);
    assert.deepEqual([...input.subarray(0, 2)], [PROTOCOL_VERSION, MessageType.INPUT]);
    assert.equal(input.toString("hex", 2, 10), token);
    assert.equal(input.readUInt32BE(10), 1);
    assert.equal(input[18], 1);
    assert.deepEqual([...frame({ type: "leave" })], [0, 2, PROTOCOL_VERSION, MessageType.LEAVE]);
});

test("ids use 5 bytes when numbered and a string otherwise", () => {
    const sizeOf = id => encode({ type: "snapshot", seq: 0, tick: 0, ack: 0, alive: true, snakes: [], pellets: [], leaderboard: [], deaths: [id] }).length;
    assert.equal(sizeOf("player1") - sizeOf("pellet2"), 0);
    assert.ok(sizeOf("player01") > sizeOf("player1"));   // not canonical, sent as a string
    for (const id of ["player0", "player4294967295", "player4294967296", "x", "pellet", ""]) {
        assert.deepEqual(decode(encode({ ...snapshot, snakes: [], pellets: [], leaderboard: [], deaths: [id] })).deaths, [id]);
    }
});

test("decode returns null for malformed data and never throws", () => {
    const good = encode(snapshot);
    const bad = [
        undefined, "text", Buffer.alloc(0), Buffer.alloc(1), Buffer.alloc(600),
        Buffer.from("garbage"),
        good.subarray(0, good.length - 1),                // truncated
        Buffer.concat([good, Buffer.from([0])]),          // trailing byte
        Buffer.from([PROTOCOL_VERSION + 1, MessageType.PING, 0, 0, 0, 0, 0, 0, 0, 0]),
        Buffer.from([PROTOCOL_VERSION, 200]),             // unknown type
        Buffer.from([PROTOCOL_VERSION, MessageType.JOIN_ERROR, 9]),
        Buffer.from([PROTOCOL_VERSION, MessageType.JOIN]),            // name length missing
        Buffer.from([PROTOCOL_VERSION, MessageType.JOIN, 0, 0]),
        Buffer.from([PROTOCOL_VERSION, MessageType.JOIN, 5, 97])
    ];
    for (const data of bad) assert.equal(decode(data), null);

    // a huge claimed count cannot allocate or loop forever
    const lie = Buffer.from(good);
    lie.writeUInt16BE(65535, 15);
    assert.equal(decode(lie), null);
});

test("random bytes never throw", () => {
    for (let i = 0; i < 2000; i++) {
        const data = Buffer.alloc(1 + Math.floor(Math.random() * 80));
        for (let j = 0; j < data.length; j++) data[j] = Math.floor(Math.random() * 256);
        data[0] = PROTOCOL_VERSION;
        data[1] = 1 + Math.floor(Math.random() * 10);
        decode(data);
    }
});

test("a JOIN from another version still decodes so it can be refused", () => {
    const joined = decode(Buffer.from([PROTOCOL_VERSION + 1, MessageType.JOIN]));
    assert.deepEqual(joined, { type: "join", version: PROTOCOL_VERSION + 1 });
    const longer = decode(Buffer.from([PROTOCOL_VERSION + 1, MessageType.JOIN, 9, 9, 9]));
    assert.deepEqual(longer, { type: "join", version: PROTOCOL_VERSION + 1 });
});

test("encode rejects values the protocol cannot carry", () => {
    assert.throws(() => encode({ type: "nope" }));
    assert.throws(() => encode({ type: "input", token: "short", seq: 1, heading: 0, boost: false }));
    assert.throws(() => encode({ type: "input", token, seq: -1, heading: 0, boost: false }));
    assert.throws(() => encode({ type: "input", token, seq: 1.5, heading: 0, boost: false }));
    assert.throws(() => encode({ type: "input", token, seq: 1, heading: "north", boost: false }));
    assert.throws(() => encode({ type: "join_error", reason: "because" }));
    const huge = { ...snapshot, pellets: Array.from({ length: 3000 }, (_, i) => ({ id: `pellet${i}`, x: 0, y: 0, value: 1 })) };
    assert.ok(encode(huge).length < MAX_DATAGRAM);
    assert.throws(() => encode({ ...snapshot, pellets: Array.from({ length: 70000 }, () => huge.pellets[0]) }));
});

test("frame reader rebuilds split and merged messages", () => {
    const got = [];
    const read = createFrameReader(m => got.push(m), () => assert.fail("error"));
    const bytes = Buffer.concat([frame({ type: "ping", time: 1 }), frame({ type: "leave" }), frame({ type: "death", tick: 5 })]);
    for (let i = 0; i < bytes.length; i++) read(bytes.subarray(i, i + 1));   // one byte at a time
    read(bytes);                                                              // all at once
    assert.deepEqual(got.map(m => m.type), ["ping", "leave", "death", "ping", "leave", "death"]);
});

test("frame reader reports bad lengths and bad payloads once", () => {
    for (const bytes of [Buffer.from("x".repeat(100)), Buffer.from([0, 0]), Buffer.from([0, 3, 9, 9, 9]), Buffer.from([4, 0])]) {
        let errors = 0;
        const read = createFrameReader(() => {}, () => errors++, 1024);
        read(bytes);
        read(frame({ type: "leave" }));
        if (bytes.readUInt16BE(0) <= 1024) assert.ok(errors <= 1);
        else assert.equal(errors, 1);
    }
    let errors = 0;
    createFrameReader(() => {}, () => errors++)(Buffer.from([0, 3, 9, 9, 9]));
    assert.equal(errors, 1);
});

test("sequence window drops stale and duplicate numbers and counts gaps", () => {
    const w = new SequenceWindow();
    assert.equal(w.accept(5), true);       // first number can start anywhere
    assert.equal(w.accept(5), false);
    assert.equal(w.accept(4), false);
    assert.equal(w.accept(8), true);
    assert.equal(w.missing, 2);
    for (const bad of [-1, 1.5, NaN, "9", undefined, 2 ** 32]) assert.equal(w.accept(bad), false);

    const fresh = new SequenceWindow();
    assert.equal(fresh.accept(0), true);
    assert.equal(fresh.missing, 0);
});

test("sequence window survives wrapping past 2^32", () => {
    const w = new SequenceWindow();
    assert.equal(w.accept(0xfffffffe), true);
    assert.equal(w.accept(1), true);       // wrapped, skipping 0xffffffff and 0
    assert.equal(w.missing, 2);
    assert.equal(w.accept(0xffffffff), false);
});
