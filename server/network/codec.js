// TODO: message encoding -- to be replaced by common/protocol (Role 3).
// exists so the networking layer can run before the spec is frozen.
// Format: one JSON object per UDP datagram; newline-delimited JSON on TCP.

export function encode(message) {
    return Buffer.from(JSON.stringify(message));
}

// returns null for anything malformed, so bad input never throws.
export function decode(data) {
    try {
        const message = JSON.parse(data.toString());
        return message && typeof message.type === "string" ? message : null;
    } catch {
        return null;
    }
}

// TCP = byte stream, so each message needs an explicit end marker.
export function frame(message) {
    return JSON.stringify(message) + "\n";
}

// rebuilds messages that TCP split/merged. length cap prevents unlimited buffer growth (if no newline)
export function createFrameReader(onMessage, onError, maxLength = 4096) {
    let buffer = "";

    return chunk => {
        buffer += chunk;
        let end;

        while ((end = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 1);
            const message = line.length <= maxLength ? decode(line) : null;

            if (!message) {
                buffer = "";
                onError();
                return;
            }
            onMessage(message);
        }

        if (buffer.length > maxLength) {
            buffer = "";
            onError();
        }
    };
}
