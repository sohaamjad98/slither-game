// Binary encoder/decoder for every message in PROTOCOL.md.
// All integers and floats are big-endian. Every message starts with
// [version u8][type u8]. decode() never throws: anything malformed gives null.
// encode() throws (TypeError/RangeError) for values the protocol cannot carry.

export const PROTOCOL_VERSION = 2;

export const MessageType = Object.freeze({
    JOIN: 1,
    WELCOME: 2,
    JOIN_ERROR: 3,
    INPUT: 4,
    SNAPSHOT: 5,
    PING: 6,
    PONG: 7,
    DEATH: 8,
    LEAVE: 9
});

// largest payload a single UDP datagram can carry (65535 - 8 UDP - 20 IP)
export const MAX_DATAGRAM = 65507;

const JOIN_ERRORS = ["server_full", "no_spawn_space", "bad_version"];
const ID_PREFIXES = ["", "player", "pellet"];   // code 0 = raw string follows
const TOKEN_PATTERN = /^[0-9a-f]{16}$/;

// Builds one message into a byte buffer. Every write checks that the value
// fits its field (checkInteger/checkNumber), so a bad value fails loudly at
// the sender instead of arriving as a silently wrapped number. The buffer
// starts at 256 bytes, enough for nearly every message except a snapshot,
// and doubles when needed, so a large snapshot costs a few copies, not one
// per field.
class Writer {
    constructor(version, type) {
        this.buffer = Buffer.allocUnsafe(256);
        this.length = 0;
        this.u8(version);
        this.u8(type);
    }

    ensure(extra) {
        if (this.length + extra <= this.buffer.length) return;
        const grown = Buffer.allocUnsafe(Math.max(this.buffer.length * 2, this.length + extra));
        this.buffer.copy(grown, 0, 0, this.length);
        this.buffer = grown;
    }

    u8(value) {
        checkInteger(value, 0, 0xff);
        this.ensure(1);
        this.buffer[this.length++] = value;
    }

    u16(value) {
        checkInteger(value, 0, 0xffff);
        this.ensure(2);
        this.length = this.buffer.writeUInt16BE(value, this.length);
    }

    u32(value) {
        checkInteger(value, 0, 0xffffffff);
        this.ensure(4);
        this.length = this.buffer.writeUInt32BE(value, this.length);
    }

    i32(value) {
        checkInteger(value, -0x80000000, 0x7fffffff);
        this.ensure(4);
        this.length = this.buffer.writeInt32BE(value, this.length);
    }

    f32(value) {
        checkNumber(value);
        this.ensure(4);
        this.length = this.buffer.writeFloatBE(value, this.length);
    }

    f64(value) {
        checkNumber(value);
        this.ensure(8);
        this.length = this.buffer.writeDoubleBE(value, this.length);
    }

    bytes(data) {
        this.ensure(data.length);
        this.length += data.copy(this.buffer, this.length);
    }

    token(value) {
        if (typeof value !== "string" || !TOKEN_PATTERN.test(value)) {
            throw new TypeError("token must be 16 lowercase hex characters");
        }
        this.bytes(Buffer.from(value, "hex"));
    }

    // "player12" and "pellet409" cost 5 bytes; any other id is sent as a string.
    id(value) {
        if (typeof value !== "string") throw new TypeError("id must be a string");
        for (let code = 1; code < ID_PREFIXES.length; code++) {
            const prefix = ID_PREFIXES[code];
            if (!value.startsWith(prefix)) continue;
            const digits = value.slice(prefix.length);
            const number = Number(digits);
            if (/^(0|[1-9]\d*)$/.test(digits) && number <= 0xffffffff) {
                this.u8(code);
                this.u32(number);
                return;
            }
        }
        this.u8(0);
        this.string(value);
    }

    // [length u8][UTF-8 bytes]; a missing string is sent as empty.
    string(value = "") {
        if (typeof value !== "string") throw new TypeError("expected a string");
        const raw = Buffer.from(value, "utf8");
        this.u8(raw.length);
        this.bytes(raw);
    }

    finish() {
        if (this.length > MAX_DATAGRAM) {
            throw new RangeError(`message is ${this.length} bytes, the limit is ${MAX_DATAGRAM}`);
        }
        return this.buffer.subarray(0, this.length);
    }
}

function checkInteger(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${value} is not an integer from ${min} to ${max}`);
    }
}

function checkNumber(value) {
    if (typeof value !== "number") throw new TypeError("expected a number");
}

// Reads past the end throw a RangeError, which decode() turns into null.
class Reader {
    constructor(data, position) {
        this.data = data;
        this.position = position;
    }

    take(size) {
        if (this.position + size > this.data.length) throw new RangeError("truncated");
        const start = this.position;
        this.position += size;
        return start;
    }

    u8() { return this.data[this.take(1)]; }
    u16() { return this.data.readUInt16BE(this.take(2)); }
    u32() { return this.data.readUInt32BE(this.take(4)); }
    i32() { return this.data.readInt32BE(this.take(4)); }
    f32() { return this.data.readFloatBE(this.take(4)); }
    f64() { return this.data.readDoubleBE(this.take(8)); }
    token() { return this.data.toString("hex", this.take(8), this.position); }

    string() {
        const start = this.take(this.u8());
        return this.data.toString("utf8", start, this.position);
    }

    id() {
        const code = this.u8();
        if (code === 0) return this.string();
        if (code >= ID_PREFIXES.length) throw new RangeError("bad id");
        return ID_PREFIXES[code] + this.u32();
    }

    // a message must use every byte, so trailing junk is malformed
    done() {
        if (this.position !== this.data.length) throw new RangeError("trailing bytes");
    }
}

// One function per message type. Each writes the fields in exactly the
// order of the tables in PROTOCOL.md, so the spec and code can be compared
// line by line; the matching decoder below reads them in the same order.
const encoders = {
    join(w, m) { w.string(m.name); },

    welcome(w, m) {
        w.id(m.playerId);
        w.token(m.token);
        w.u16(m.udpPort);
        w.f32(m.tickRate);
        w.f32(m.snapshotRate);
        w.f32(m.width);
        w.f32(m.height);
    },

    join_error(w, m) {
        const code = JOIN_ERRORS.indexOf(m.reason);
        if (code === -1) throw new RangeError(`unknown join error: ${m.reason}`);
        w.u8(code + 1);
    },

    input(w, m) {
        w.token(m.token);
        w.u32(m.seq);
        w.f32(m.heading);
        w.u8(m.boost ? 1 : 0);
    },

    // Variable-length lists are each preceded by their count (u16, or u8 for
    // the leaderboard, which is never longer than 10), so the reader knows
    // how many entries follow without any separator bytes.
    snapshot(w, m) {
        w.u32(m.seq);
        w.u32(m.tick);
        w.i32(m.ack);
        w.u8(m.alive ? 1 : 0);

        w.u16(m.snakes.length);
        for (const snake of m.snakes) {
            w.id(snake.id);
            w.string(snake.name);
            w.f32(snake.x);
            w.f32(snake.y);
            w.f32(snake.heading);
            w.f32(snake.score);
            w.u8((snake.alive ? 1 : 0) | (snake.boosting ? 2 : 0));   // two booleans in one byte
            w.u16(snake.segments.length);
            for (const segment of snake.segments) {
                w.f32(segment.x);
                w.f32(segment.y);
            }
        }

        w.u16(m.pellets.length);
        for (const pellet of m.pellets) {
            w.id(pellet.id);
            w.f32(pellet.x);
            w.f32(pellet.y);
            w.f32(pellet.value);
        }

        w.u8(m.leaderboard.length);
        for (const entry of m.leaderboard) {
            w.id(entry.id);
            w.string(entry.name);
            w.f32(entry.score);
        }

        w.u16(m.deaths.length);
        for (const id of m.deaths) w.id(id);
    },

    ping(w, m) { w.f64(m.time); },
    pong(w, m) { w.f64(m.time); },
    death(w, m) { w.u32(m.tick); },
    leave(w) {}
};

// Keyed by the type byte. A decoder may throw on anything malformed (a
// truncated field, an unknown code, a reserved flag bit set); decode() turns
// every such throw into null.
const decoders = {
    [MessageType.JOIN](r) {
        return { type: "join", version: PROTOCOL_VERSION, name: r.string() };
    },

    [MessageType.WELCOME](r) {
        return {
            type: "welcome",
            playerId: r.id(),
            token: r.token(),
            udpPort: r.u16(),
            tickRate: r.f32(),
            snapshotRate: r.f32(),
            width: r.f32(),
            height: r.f32()
        };
    },

    [MessageType.JOIN_ERROR](r) {
        const reason = JOIN_ERRORS[r.u8() - 1];
        if (!reason) throw new RangeError("unknown join error");
        return { type: "join_error", reason };
    },

    [MessageType.INPUT](r) {
        const token = r.token();
        const seq = r.u32();
        const heading = r.f32();
        const flags = r.u8();
        if (flags > 1) throw new RangeError("reserved flag bits");
        return { type: "input", token, seq, heading, boost: flags === 1 };
    },

    [MessageType.SNAPSHOT](r) {
        const seq = r.u32();
        const tick = r.u32();
        const ack = r.i32();
        const alive = flag(r.u8());

        const snakes = [];
        for (let n = r.u16(); n > 0; n--) {
            const id = r.id();
            const name = r.string();
            const x = r.f32();
            const y = r.f32();
            const heading = r.f32();
            const score = r.f32();
            const flags = r.u8();
            if (flags > 3) throw new RangeError("reserved flag bits");
            const segments = [];
            for (let s = r.u16(); s > 0; s--) segments.push({ x: r.f32(), y: r.f32() });
            snakes.push({
                id, name, x, y, heading, score,
                alive: (flags & 1) === 1,
                boosting: (flags & 2) === 2,
                segments
            });
        }

        const pellets = [];
        for (let n = r.u16(); n > 0; n--) {
            pellets.push({ id: r.id(), x: r.f32(), y: r.f32(), value: r.f32() });
        }

        const leaderboard = [];
        for (let n = r.u8(); n > 0; n--) leaderboard.push({ id: r.id(), name: r.string(), score: r.f32() });

        const deaths = [];
        for (let n = r.u16(); n > 0; n--) deaths.push(r.id());

        return { type: "snapshot", seq, tick, ack, alive, snakes, pellets, leaderboard, deaths };
    },

    [MessageType.PING](r) { return { type: "ping", time: r.f64() }; },
    [MessageType.PONG](r) { return { type: "pong", time: r.f64() }; },
    [MessageType.DEATH](r) { return { type: "death", tick: r.u32() }; },
    [MessageType.LEAVE]() { return { type: "leave" }; }
};

// A one-byte boolean. Values other than 0 and 1 are rejected rather than
// treated as true, so reserved bits stay free for a later protocol version.
function flag(byte) {
    if (byte > 1) throw new RangeError("reserved flag bits");
    return byte === 1;
}

// message object -> bytes (version and type header included). Throws for a
// value the protocol cannot carry, which is a bug in the sender.
export function encode(message) {
    const type = message && MessageType[String(message.type).toUpperCase()];
    if (!type) throw new TypeError(`unknown message type: ${message?.type}`);
    const writer = new Writer(PROTOCOL_VERSION, type);
    encoders[message.type](writer, message);
    return writer.finish();
}

// returns null for anything malformed, so bad input never throws.
export function decode(data) {
    try {
        if (!Buffer.isBuffer(data) || data.length < 2) return null;

        // The version byte of a JOIN is readable in every version, whatever
        // follows it, so a server can tell a client it has to refuse why.
        if (data[1] === MessageType.JOIN && data[0] !== PROTOCOL_VERSION) {
            return { type: "join", version: data[0] };
        }
        if (data[0] !== PROTOCOL_VERSION) return null;

        const read = decoders[data[1]];
        if (!read) return null;
        const reader = new Reader(data, 2);
        const message = read(reader);
        reader.done();
        return message;
    } catch {
        return null;
    }
}
