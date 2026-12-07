// Shared by the server, the client and bots. Spec: PROTOCOL.md.
import { encode, decode } from "./codec.js";
import { frame as frameMessage, frameBytes, createFrameReader, MAX_FRAME } from "./framing.js";

export { PROTOCOL_VERSION, MessageType, MAX_DATAGRAM } from "./codec.js";
export { SequenceWindow } from "./sequence.js";
export { encode, decode, frameBytes, createFrameReader, MAX_FRAME };

// message -> length-prefixed TCP bytes
export const frame = message => frameMessage(message, encode);
