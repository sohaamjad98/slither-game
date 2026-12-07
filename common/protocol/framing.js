// TCP is a byte stream, so every message is sent as [length u16][payload].
// UDP needs none of this: one datagram is one message.

import { decode } from "./codec.js";

export const MAX_FRAME = 1024;

export function frame(message, encode) {
    return frameBytes(encode(message));
}

export function frameBytes(payload) {
    if (payload.length > 0xffff) throw new RangeError("frame too large");
    const out = Buffer.allocUnsafe(2 + payload.length);
    out.writeUInt16BE(payload.length, 0);
    payload.copy(out, 2);
    return out;
}

// rebuilds messages that TCP split or merged. A bad length or a payload that
// does not decode calls onError once and ignores everything after it.
export function createFrameReader(onMessage, onError, maxLength = MAX_FRAME) {
    let pending = Buffer.alloc(0);
    let failed = false;

    const fail = () => {
        failed = true;
        pending = Buffer.alloc(0);
        onError();
    };

    return chunk => {
        if (failed) return;
        pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);

        while (pending.length >= 2) {
            const length = pending.readUInt16BE(0);
            if (length < 2 || length > maxLength) return fail();
            if (pending.length < 2 + length) return;

            const message = decode(pending.subarray(2, 2 + length));
            pending = pending.subarray(2 + length);
            if (!message) return fail();
            onMessage(message);
        }
    };
}
