# Team 17: A Slither.io-style Multiplayer Game

<!--
Assembly copy of the final report (Role 3 assembles and edits).
Sections 1, 2, 3.1 and 3.2 are Role 3's and are complete.
Sections marked TODO(Role N) are waiting for that person's text; paste it in
place of the marker, then delete the marker. Export to PDF once every marker
is gone.
-->

## 1. Motivation

Real-time multiplayer games are one of the hardest everyday workloads a
network carries. A web page can take a second to load and nobody minds. In a
game where snakes move at 120 world units per second, a quarter-second delay is
enough for a player to steer into a body that their screen said was not there.
The network in between offers no guarantees: packets are delayed by varying
amounts (jitter), some never arrive (loss), and some arrive in a different
order from the one they were sent in.

Slither.io shows the problem at a manageable size. Each player controls one
snake with only two inputs, a direction and a boost button, but those inputs
act on a shared world: many snakes, hundreds of pellets, and collisions that
decide who lives. The game only works if every player sees the same world,
nobody can cheat by reporting their own position, and movement still looks
smooth when the network misbehaves.

We chose to build a game in this style because it forces the central
decisions of networked application design and makes the consequences visible
on screen. Which data must arrive reliably, and which only needs to be fresh?
How much state should be sent, and how often? How does a receiver tell a stale
packet from a current one? How does a client stay smooth while it waits for
the next update? The same questions sit behind video calls, live
collaborative editors, remote-control and telemetry systems, and other
applications that have to feel immediate over an imperfect network.

## 2. Project Goals

We set three goals, each with a test that shows whether it was met.

**G1. A working game for ten players.** An authoritative server, a desktop
client and at least ten simultaneous players. Players can join with a
nickname, steer, boost, eat pellets, grow, collide, die, respawn and leave at
any time without disturbing anyone else.

**G2. A written application-layer protocol.** A specification of every
message, its byte layout and its transport, implemented once in a library
that the server, client and test bots all share, with unit tests.

**G3. Behaviour under a bad network.** Measurements of round-trip time,
snapshot rate, packet loss and bandwidth when latency, jitter and packet loss
are added between client and server.

Design targets that follow from these goals:

| Target                            | Value                  | Reason                                                   |
| --------------------------------- | ---------------------- | -------------------------------------------------------- |
| Simulation rate                   | 30 ticks/s             | Smooth enough for 120–200 units/s movement               |
| Snapshot rate                     | 20 per second, per player | A new picture every 50 ms; the client interpolates between them |
| Input rate                        | 30 per second, per player | A lost input is replaced within one tick              |
| Downstream bandwidth per player   | under 1 Mbit/s         | Playable on home and mobile connections                  |
| Dead-client detection             | 5 s                    | A crashed player's snake is removed promptly             |
| Authority                         | Server only            | Clients send intent, never positions, so they cannot cheat by moving themselves |

**What we completed.**

| Goal / feature                                   | Status   | Evidence                                                                 |
| ------------------------------------------------ | -------- | ------------------------------------------------------------------------ |
| Authoritative server, 30 Hz simulation           | Done     | Simulation and networking test suites                                    |
| Desktop client with interpolation, menus, nicknames | Done  | Client tests; 30-second ten-player gameplay recording                    |
| Ten players at once                              | Done     | Ten live clients for 20 s: each received 392 snapshots (19.6/s), 8 deaths and respawns, all sessions cleaned up on leave |
| Written protocol and shared library (G2)         | Done     | §3.2, `common/protocol/PROTOCOL.md`, 11 protocol unit tests              |
| Bandwidth under 1 Mbit/s per player              | Done     | 231 kbit/s average per player with ten players (§3.2)                    |
| Behaviour under impairment (G3)                  | TODO(Role 5) | §4                                                                   |

Out of scope: matchmaking across several servers, accounts and persistence,
encryption, and client-side prediction (see the client design, §3.5).

## 3. Application Design and Implementation

### 3.1 Architecture

![Component diagram](component-diagram.svg)

*Figure 1. High-level components. One shared protocol library is compiled
into every component that sends or receives messages. The impairment relay
is placed between clients and server only during test runs.*

The system is divided into five components with narrow interfaces between
them:

- The **desktop client** reads the mouse and keyboard, sends a heading and a
  boost flag 30 times a second, and draws the snapshots it receives,
  interpolating between them.
- **Bot clients** do the same without a window, so that tests can run ten or
  more players and record what each one experiences.
- The server's **networking layer** owns sockets and sessions. It turns
  incoming UDP inputs into entries in an input queue, and turns each tick's
  world state into a separate snapshot for each player that contains only
  what is near that player.
- The **simulation** never touches a socket. It reads the input queue,
  advances the world 30 times a second and hands the new state back to the
  networking layer.
- The **shared protocol library** (`common/protocol`) is the only code that
  turns messages into bytes and back. Because the server, client and bots all
  import it, a message can only be built or read one way.

### 3.2 Application-layer protocol design

The full byte-level specification is `common/protocol/PROTOCOL.md`; the
implementation is `common/protocol/codec.js`, `framing.js` and `sequence.js`.

#### Two channels

Each client holds one TCP connection and sends and receives UDP datagrams on
a second port. Messages are assigned to a channel by asking what happens when
one arrives late:

- **TCP** carries JOIN, WELCOME, JOIN_ERROR, PING, PONG, DEATH and LEAVE.
  These are rare and each one matters: a lost WELCOME means the player never
  gets in, and a lost DEATH leaves the client drawing a snake that no longer
  exists. TCP's retransmission delay is acceptable for them.
- **UDP** carries INPUT and SNAPSHOT, which are nearly all of the traffic.
  Each one replaces the one before it. If snapshot 41 is lost and snapshot 42
  has arrived, 41 is worthless. Over TCP, snapshot 42 would be held back until
  41 had been retransmitted (head-of-line blocking), turning one lost packet
  into a visible freeze. UDP lets the client simply skip it.

#### Session flow

```
Client                                      Server
  | --- TCP connect --------------------------> |
  | --- JOIN (nickname) ----------------------> |  version check, spawn snake
  | <--- WELCOME (id, token, UDP port, rates) - |  or JOIN_ERROR, then close
  | === INPUT (UDP, 30/s) ====================> |  first one registers our UDP address
  | <=================== SNAPSHOT (UDP, 20/s) = |  nearby world, last input applied
  | --- PING (TCP, 1/s) ----------------------> |
  | <------------------------------ PONG ----- |  same timestamp back -> round-trip time
  | <------------------------------ DEATH ---- |  respawn is automatic
  | --- LEAVE --------------------------------> |  or close; 5 s of silence also ends it
```

WELCOME gives the client an 8-byte random **token** that must be included in
every INPUT. UDP has no connection, so the token is what ties an anonymous
datagram to a session, and it stops anyone who can guess a player ID from
steering another player's snake. The server learns where to send snapshots
from the source address of the client's first valid INPUT rather than from
the TCP connection. This keeps the game working behind NAT, which maps the TCP
and UDP ports independently.

#### Message format

We chose a custom **binary** format over JSON. Every message begins with two
header bytes, a protocol version and a message type, followed by fixed-layout
fields. All numbers are big-endian (network byte order). On TCP, which is a
byte stream with no message boundaries, each message is preceded by a 2-byte
length; a receiver can therefore reject an oversized frame before buffering
it. On UDP each datagram is exactly one message.

*Table 1. Messages (sizes include the 2-byte header).*

| Type | Message    | Direction | Channel | Body                                                              | Size        |
| ---- | ---------- | --------- | ------- | ----------------------------------------------------------------- | ----------- |
| 1    | JOIN       | C → S     | TCP     | nickname (string)                                                 | 3 + name    |
| 2    | WELCOME    | S → C     | TCP     | player id, token (8 B), UDP port (u16), tick rate, snapshot rate, world width, height (f32) | 33 |
| 3    | JOIN_ERROR | S → C     | TCP     | reason (u8): server_full, no_spawn_space, bad_version             | 3           |
| 4    | INPUT      | C → S     | UDP     | token (8 B), seq (u32), heading (f32, radians), flags (u8, bit 0 = boost) | 19  |
| 5    | SNAPSHOT   | S → C     | UDP     | seq (u32), tick (u32), ack (i32), alive flag, then snakes, pellets, top-10 leaderboard, deaths | 22 + content |
| 6/7  | PING/PONG  | C ↔ S     | TCP     | time (f64); PONG echoes PING's value                              | 10          |
| 8    | DEATH      | S → C     | TCP     | tick (u32)                                                        | 6           |
| 9    | LEAVE      | C → S     | TCP     | none                                                              | 2           |

Inside a SNAPSHOT, each snake is its id, nickname, head position, heading,
score, a flags byte (alive, boosting) and its body segments as pairs of 32-bit
floats. Each pellet is its id, position and value.

Two shared encodings keep messages compact without restricting the
simulation:

- **Identifiers.** The simulation names entities `"player12"` and
  `"pellet409"`. On the wire an id is a 1-byte code followed by the number as
  a `u32` (5 bytes), and the decoder rebuilds the original string. Any id that
  does not match either pattern is sent as a length-prefixed string under code
  0, so the simulation is free to change its naming.
- **Strings** (nicknames) are a 1-byte length followed by UTF-8 bytes. The
  server keeps only printable ASCII, the characters the client's bitmap font
  can draw, and cuts names to 16 characters.

**Why binary.** The first version of the networking code exchanged JSON so
the other components could be built before the protocol was finished. We
measured both formats on the same traffic: ten clients playing for 20
seconds, 3,920 snapshots. For each snapshot actually sent, we compared the
binary size with what the JSON codec would have produced.

*Table 2. Snapshot size, ten players.*

| Format       | Mean    | Median  | 95th percentile | Largest  | Per player at 20/s |
| ------------ | ------- | ------- | --------------- | -------- | ------------------ |
| JSON         | 6,545 B | 6,869 B | 9,132 B         | 11,489 B | ≈ 1.05 Mbit/s      |
| Binary (ours)| 1,442 B | 1,523 B | 1,958 B         | 2,406 B  | ≈ 231 kbit/s       |

The binary format is 4.5 times smaller. JSON repeats every field name for
every body segment and writes each coordinate as up to 18 characters of
text; binary uses 8 bytes per segment. The cost is that packets cannot be read
by eye, so the specification tables and the unit tests take on the job of
showing what is on the wire.

**Limitation.** 74% of the binary snapshots in this run were larger than
1,200 bytes, so on a real network most are split into two IP fragments.
Losing either fragment loses the whole snapshot. This costs smoothness but
not correctness, because the next snapshot arrives 50 ms later. Body segments
are most of each snapshot. Sending each segment as a 16-bit offset from the
previous one, instead of two 32-bit floats, would roughly halve that part and
bring a typical snapshot inside one packet. We prototyped this encoding with
an error of at most 1/32 world unit per segment, but it is not in the final
protocol.

#### Sequence numbers and acknowledgement

UDP may drop, duplicate or reorder datagrams. Both UDP messages therefore
carry a 32-bit sequence number that goes up by one for each datagram sent:
INPUT is numbered by the client and SNAPSHOT by the server, separately for
each client. Each receiver keeps a `SequenceWindow`:

- It **accepts** a packet only if its number is newer than every number
  accepted before, and drops duplicates and late arrivals. For inputs and
  snapshots this is the correct rule, because each one replaces the previous
  one, and acting on an old one would move a snake backwards in time.
- It **counts gaps**. Because numbers are consecutive, a jump from 10 to 13
  means two packets were lost or arrived too late to use. This gives a loss
  estimate with no extra traffic; the server reports it as `inputsLost`.
- It compares numbers **modulo 2^32**: a number counts as newer if it is
  less than 2^31 ahead. The counter can therefore wrap past its maximum
  without the receiver rejecting every later packet.

Snapshots have their own counter rather than reusing the simulation tick,
because the server sends 20 snapshots for every 30 ticks. Ticks skip numbers
even when nothing is lost, which would make every skip look like a loss.

Each snapshot also carries `ack`, the highest INPUT number the server has
applied, or −1 if none. A client or bot can compare it with its own latest
number to see how many inputs are still in transit, and time the gap between
sending an input and seeing it acknowledged.

#### Robustness and versioning

- **Decoders never throw** on data from the network. A truncated message, an
  unknown type, reserved flag bits set, or extra bytes after the last field
  all decode to "invalid". Invalid UDP datagrams are dropped; on TCP the
  connection is closed, because a byte stream that has lost its framing
  cannot be put back in step.
- **Encoders refuse** values the format cannot carry (a malformed token, an
  out-of-range number). The server skips a snapshot it cannot encode instead
  of stopping the tick loop for every player.
- **Versioning.** Any layout change increases the version byte. The two
  header bytes never change, so a server can always recognise a JOIN from a
  client of a different version and reply `bad_version` rather than drop the
  connection without explanation.

**Testing.** The protocol's unit tests check that:

- every message type round-trips;
- the byte layout matches the specification;
- malformed and random input always decodes to "invalid" without throwing;
- a JOIN from another version is still recognised;
- TCP messages are rebuilt correctly however the byte stream is split or
  merged;
- sequence windows drop stale numbers, count gaps and survive wrapping.

The networking integration tests check end-to-end behaviour over real
sockets: stale and forged inputs are dropped, snapshots arrive with
consecutive numbers, and lost inputs are counted.

### 3.3 Network protocols used

TODO(Role 2): sockets, the TCP/UDP split from the server's side, handshake,
heartbeats and timeouts, interest management, rate limiting. Source: header
comments in `server/network/server.js`.

### 3.4 Key data structures and algorithms

TODO(Role 1): spatial grid, segment storage, tick loop.
Source: `server/sim/README.md`.

### 3.5 Client design

TODO(Role 4): render loop, interpolation buffer, input.
Source: `client/DESIGN.md`, trimmed to report length.

## 4. Evaluations

TODO(Role 5): functionality, robustness and performance runs under latency,
jitter and loss, with charts. Measurements the protocol already provides:
the server's `stats` (`inputsLost`, `snapshotBytes`, `largestSnapshot`), the
client's `connection.snapshots.missing` (snapshot loss), and round-trip time
from PING/PONG.

## 5. Compile and Usage

TODO(Role 2): adapt from the root `README.md`.

---

### Assembly checklist (Role 3)

- [x] Motivation
- [x] Project Goals
- [x] Component diagram and architecture overview
- [x] Application-layer protocol design
- [ ] Role 1 subsection received and edited
- [ ] Role 2 subsection and Compile and Usage received and edited
- [ ] Role 4 subsection received and edited
- [ ] Role 5 Evaluations received; fill the G3 row of the goals table
- [ ] Remove "Role N" wording and TODO markers from the final text
- [ ] Figures and tables numbered and referenced in the text
- [ ] Exported to PDF; page breaks checked
