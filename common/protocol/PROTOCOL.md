# Slither network protocol, version 2

One implementation (`index.js`) is shared by the server, the client and bots.
All numbers are **big-endian**. `f32` is an IEEE-754 float, `f64` a double.

## Transports

| Transport | Carries                                   | Framing                                  |
| --------- | ----------------------------------------- | ---------------------------------------- |
| TCP       | JOIN, WELCOME, JOIN_ERROR, PING, PONG, DEATH, LEAVE | `[length u16][message]`, length counts the message bytes (2 to 1024) |
| UDP       | INPUT (client to server), SNAPSHOT (server to client) | one datagram = one message, at most 65507 bytes |

A TCP frame with a bad length, or a message that does not decode, is a
protocol error: the receiver closes the connection. A UDP datagram that does
not decode is silently dropped.

## Message header

Every message starts with:

| Offset | Type | Field                                      |
| ------ | ---- | ------------------------------------------ |
| 0      | u8   | protocol version (`2`)                     |
| 1      | u8   | message type                               |

A message whose version is not `2` is malformed, **except JOIN**: for a JOIN
only the two header bytes are read when the version is wrong, whatever follows.
That lets a server tell an old or new client `bad_version` instead of just
hanging up.
A message must use every byte; trailing bytes are malformed.

## Shared encodings

- **token**: 8 bytes, written as 16 lowercase hex characters in code.
- **id**: `[code u8]` then
  - `1` + `u32`: `"player<n>"`, `2` + `u32`: `"pellet<n>"` (n canonical decimal, 0 to 2^32-1)
  - `0` + string: any other id
- **string**: `[length u8][UTF-8 bytes]`.
- **flags**: reserved bits must be 0.

## Messages

### 1 JOIN (client to server, TCP)
| Field | Type   | Notes |
| ----- | ------ | ----- |
| name  | string | the nickname other players see; may be empty |

The server keeps printable ASCII only, collapses spaces and cuts the name to
16 characters. It answers WELCOME or JOIN_ERROR.

### 2 WELCOME (server to client, TCP)
| Field        | Type  |
| ------------ | ----- |
| playerId     | id    |
| token        | token |
| udpPort      | u16   |
| tickRate     | f32   |
| snapshotRate | f32   |
| width        | f32   |
| height       | f32   |

### 3 JOIN_ERROR (server to client, TCP)
`reason u8`: `1` server_full, `2` no_spawn_space, `3` bad_version.
The server closes the connection afterwards.

### 4 INPUT (client to server, UDP, 19 bytes, about 30 Hz)
| Field   | Type | Notes                                   |
| ------- | ---- | --------------------------------------- |
| token   | token| from WELCOME; unknown tokens are dropped |
| seq     | u32  | must increase; stale and duplicate ones are dropped |
| heading | f32  | radians; the simulation rejects non-finite values |
| flags   | u8   | bit 0 = boost                           |

The first INPUT also tells the server which UDP address to reply to.

### 5 SNAPSHOT (server to client, UDP, about 20 Hz)
| Field       | Type | Notes                                            |
| ----------- | ---- | ------------------------------------------------ |
| seq         | u32  | consecutive per client; drop older, count gaps as loss |
| tick        | u32  | simulation tick                                  |
| ack         | i32  | last INPUT seq applied, `-1` if none             |
| flags       | u8   | bit 0 = your snake is alive                      |
| snakeCount  | u16  | then per snake: id, name string, x f32, y f32, heading f32, score f32, flags u8 (bit 0 alive, bit 1 boosting), segmentCount u16, segments (x f32, y f32) |
| pelletCount | u16  | then per pellet: id, x f32, y f32, value f32     |
| leaderCount | u8   | then per entry: id, name string, score f32 (top 10)           |
| deathCount  | u16  | then ids of players who died since the last snapshot |

Only snakes and pellets near the receiver are included. The server refuses to
send a snapshot over 65507 bytes (it logs and skips it).

### 6 PING / 7 PONG (TCP)
`time f64`. The client sends PING about once a second; the server answers PONG
with the same `time`, so the client can compute round-trip time.

### 8 DEATH (server to client, TCP)
`tick u32`. Respawn is automatic.

### 9 LEAVE (client to server, TCP)
Header only. Clients silent for 5 seconds are disconnected.

## Sequence numbers

`SequenceWindow.accept(seq)` returns true only for a number newer than all
seen so far (modulo 2^32, so wrapping is fine). Numbers skipped between two
accepted ones are added to `missing`, which is the loss estimate. The first
number seen may start anywhere and counts no loss.

## Changing the protocol

Bump `PROTOCOL_VERSION` for any layout change. Never change the two header
bytes, so a JOIN from any version can be refused with `bad_version`.
