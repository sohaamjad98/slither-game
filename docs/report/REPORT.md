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
| Behaviour under impairment (G3)                  | Done     | §4: up to 200 ms latency, 30 % loss, ±100 ms jitter and 32 players with no disconnects; loss measured within 1 point of the injected loss |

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

The server (`server/network/server.js`) uses Node.js's built-in sockets:
`net` for TCP and `dgram` for UDP. It listens on TCP port 4000 and UDP port
4001 on every interface, and both ports can be changed with environment
variables. §3.2 explains which messages use which channel. This section
describes how the server handles each one.

**TCP: one connection per player.** Each connection gets its own frame
reader (§3.2), and Nagle's algorithm is switched off (`setNoDelay`).
Nagle's algorithm holds small writes back to combine them into one packet,
which would delay a 6-byte DEATH or a 10-byte PONG by up to tens of
milliseconds. A connection is protected in three ways:

- It must send JOIN within 5 s, or it is closed, so idle connections
  cannot pile up.
- Its messages are rate-limited to 20 per second, with bursts of up to 40.
  A client that floods the TCP channel is disconnected.
- A frame with a bad length, or a message that does not decode, closes the
  connection, because the byte stream can no longer be split into messages.

**Handshake.** On JOIN, the server checks the protocol version, then the
player limit (32), then asks the simulation for a safe spawn point. Any of
these can fail, with the answer JOIN_ERROR `bad_version`, `server_full` or
`no_spawn_space`. On success it creates a session:

- a player id (`player<n>`) that is never reused, so a delayed packet meant
  for a player who has left cannot reach a new player
- a random 8-byte token from the operating system's secure random number
  generator
- the cleaned-up nickname
- a token-bucket rate limiter and a `SequenceWindow` for that player's inputs

It then sends WELCOME. Two Maps index the sessions: one by player id, used
for each tick's snapshots, and one by token, used to find a session from an
incoming datagram in constant time.

**UDP: one socket for all players.** Every datagram goes through the same
checks, cheapest first, so junk costs as little as possible:

1. Anything over 512 bytes is dropped before it is decoded. A real INPUT is
   19 bytes.
2. It must decode as an INPUT. Any other datagram is dropped.
3. Its token must belong to a session. Otherwise it is dropped.
4. The player's token bucket must have a token. The bucket allows 90
   inputs a second with bursts of 30. A client sends 30 a second, so this
   leaves room for packets that bunch up in the network.
5. Its sequence number must be newer than every one accepted before. A gap
   in the numbers is counted as loss (`stats.inputsLost`).
6. The simulation checks the values themselves, such as rejecting a heading
   that is not a finite number.

Snapshots are sent to the address the player's inputs come from. That
address is first set when an input reaches the end of these checks. Every
accepted input then updates it, so the game keeps working if a router's
NAT changes the player's port partway through. A packet with a forged
source address cannot redirect another player's snapshots, because it
would also need that player's secret token.

**Detecting players who leave.** There are three ways a session can end:

- **LEAVE:** the session is removed at once.
- **The TCP connection closes:** this happens when a client crashes or is
  killed, because the operating system closes the socket. The session is
  removed at once; in the evaluation this took about 22 ms (§4.3).
- **Silence:** any TCP message, and any input that carries the player's
  token and passes the rate limit, counts as a sign of life. The client's
  once-a-second PING keeps a quiet player alive. A
  check runs every second and removes any session silent for 5 s. This
  covers a client that hangs, or loses its network, without its socket
  closing. In the evaluation it took 5.02 s.

**Sending snapshots.** After each tick, the server decides whether to send a
snapshot. It adds 20/30 to a counter on every tick and sends a snapshot
whenever the counter reaches 1, so it sends exactly 20 snapshots for every
30 ticks, on two ticks out of every three. For each player it then builds a
separate snapshot, filtered by **interest management**:

- A snake is included if *any* of its segments is within 600 units of the
  player's head, so a long body crossing the screen is not missing.
- A pellet is included if it is within the same 600-unit radius.

The client's view reaches 500 units from the head at its farthest corner
(§3.5), so everything on screen is always in the snapshot. Players' names
and the top-10 leaderboard are added. The players who died since the last
snapshot are listed in it, and each dying player is also sent DEATH over
TCP at once.

Filtering keeps each snapshot proportional to what one player can see,
rather than to the size of the whole game. The evaluation measured
152 kbit/s per player with one player and 428 kbit/s with 32. The largest
snapshot was 6,457 bytes (§4.4).

A snapshot that cannot be encoded, or that would exceed the 65,507-byte
UDP limit, is logged and skipped for that player only. One bad snapshot
never stops the tick loop for everyone.

**Counters for evaluation.** The server keeps running totals that the
evaluation tools read (§4.1):
- snapshots and bytes sent, and the largest snapshot
- inputs accepted, rejected, rate-limited and lost
- timeouts

They are only counted, never acted on.

The networking tests (16) run real clients over loopback sockets. They check:
- the handshake, and each refusal reason
- that stale, duplicate and forged inputs are dropped
- that floods are rate-limited
- timeouts and cleanup
- malformed and oversized data
- that snapshots carry consecutive sequence numbers

### 3.4 Key data structures and algorithms

The simulation (`server/sim`) is the only place where game decisions are
made. It never touches a socket. Inputs come in through `queueInput()`, and
each tick's result goes out through a callback to the networking layer.
This made it possible to unit-test and benchmark the game rules without a
network (76 tests).

**Tick loop.** `Simulation` runs `tick()` 30 times a second with
`setInterval`. Every tick advances the world by the same fixed step of
1/30 s, rather than by the time that actually passed since the last tick.
This keeps movement and collisions deterministic and testable. If the
timer fires late, the game slows down slightly, but snakes never jump.

One tick does these steps in this order:

1. Apply the newest input of each player.
2. Count down respawn timers, and respawn snakes whose timer has run out.
3. Move every living snake.
4. Detect collisions and kill the snakes that crashed. Each dead snake drops
   a pellet at each of its segments that lies inside the world.
5. Let living snakes eat nearby pellets.
6. Top the pellets back up to 200.
7. Hand the new state to the networking layer.

The order matters:
- A respawned snake moves in the same tick it appears.
- Collisions are checked on the new positions.
- A snake that crashed in this tick cannot also eat.

The evaluation measured 28.7 to 30.1 ticks per second, because
`setInterval` runs slightly slow (§4.6). A whole tick, including building
and sending every player's snapshot, took 0.85 ms (median) with ten
players and 3.15 ms with 32, against a budget of 33.3 ms (§4.4).

**Data structures.**

- **Snakes and pellets are kept in Maps keyed by id** (`"player12"`,
  `"pellet409"`). Joining, dying, leaving, and eating a pellet each find or
  remove an entry in constant time. Ids stay stable, so clients can match
  the same snake across snapshots.
- **Inputs are stored in a Map with one slot per player**, not a queue.
  Only the newest heading matters, so several inputs arriving within one
  tick cost a single update, and a flood cannot make a queue grow. A second
  Map keeps the sequence number of each player's last applied input. It
  rejects stale inputs and is sent back to the client as the snapshot's
  `ack`.
- **A snake's body is an array of points, head first**, kept 10 units
  apart. Index 0 is always the head, so collision, the network and drawing
  all read the body in the same order. Growing appends a point at the
  tail, and boosting removes one from the tail, so neither shifts the rest
  of the array.
- **Respawn timers are stored in a Map** from dead player to seconds left.
  A dead snake stays in the snake Map with `alive = false`, so its player
  keeps their id and session while waiting.

**Movement.** Each tick, a snake turns toward the heading it was sent, by
at most 2π radians per second, which is a full circle per second. The
angle difference is wrapped into −π to π, so the snake always turns the
short way round. The head then moves forward at 120 units/s, or 200 units/s
when boosting.

The body uses a **follow-the-leader** rule. Any segment farther than
10 units from the segment ahead of it is pulled straight toward it until
the gap is exactly 10. This keeps the body the same length without
storing the whole path of the head. The cost is that the body cuts slightly
inside sharp turns. In very tight circles, the tail can also stop moving,
because the segments ahead never get far enough away to pull it. This is a
known limitation.

Eating a pellet adds a segment on top of the tail, which unfolds as the
snake moves. Boosting removes one segment every 0.5 s, and a snake can
never shrink below 5 segments.

**Collision detection with a spatial grid.** A snake dies when one of these
happens:
- its head comes within 10 units of a segment of *another* snake (a snake
  may cross its own body)
- its head leaves the 2000 × 2000 world

Two snakes that meet head to head both die, because each head is also
segment 0 of the other snake's body.

Comparing every head with every segment of every other snake would cost
(number of snakes) × (total segments) distance checks per tick. That cost
grows quickly, because snakes get longer as they eat. Instead, `Collision`
puts every living snake's segments into a `SpatialGrid` of 50-unit cells
once per tick. Each head then only checks the segments in the cells that
overlap a 20 × 20 square around it, which is at most 4 cells.

The grid is a Map from `"column,row"` to a list of segments, so only cells
that contain something use memory, and the size of the world does not
matter. The grid is rebuilt from scratch every tick. Every snake moves every
tick, so updating it in place would touch as many entries as rebuilding it.

All snakes are tested against the same positions before any of them is
removed. The result therefore does not depend on the order in which snakes
are stored. The simulation benchmark (`server/sim/benchmark.js`) measured an
average tick of 0.04 ms for 10 snakes and 0.78 ms for 50. This is the
simulation alone, without networking.

**Pellets and respawning.**
- Pellets are eaten by testing every living head against every pellet:
  about 10 × 200 distance checks per tick with ten players. This is cheap
  enough that pellets do not need a grid.
- New snakes are placed by trying random points at least 100 units inside
  the border, up to 100 times. A point is accepted if it is at least 30
  units from every living snake.
- After a death, the player waits 3 s. The respawn creates a new `Snake`
  object, with score 0 and the starting length, so nothing carries over
  from the previous life. If no safe point is found, the respawn is tried
  again 1 s later.
- A respawn timer that counts down by 1/30 from 3 ends at about 6 × 10⁻¹⁶,
  not exactly 0, because of floating-point rounding. A small tolerance
  stops this from delaying every respawn by one tick.

### 3.5 Client design

The desktop client is an Electron application. It only sends a heading and
a boost flag. It never decides collisions, eating, scores or respawns,
which all come from the server's snapshots.

**Processes.** Electron's main process (`client/electron/main.js`) owns
the window and the network connection (`connection.js`), because only it
has access to Node's sockets. The game page runs in a sandboxed window
with no Node APIs, and it cannot navigate away or open new windows.

The page reaches the main process only through five functions exposed by
`preload.cjs`: connect, leave, input, fullscreen, and subscribe to events.
The main process also checks that every message comes from its own
window's top-level frame. So even if the page were made to run other code,
it still could not open sockets or files.

**Connection.** `Connection` uses the shared protocol library (§3.2):
- It has 6 s to complete the whole handshake, or the player sees an error
  instead of a frozen screen.
- It checks every field of WELCOME before using it.
- It opens a UDP socket *connected* to the server's address, so the
  operating system drops datagrams from anywhere else.

Inputs are sent at a fixed 30 Hz, from their own timer rather than once per
rendered frame, so a faster monitor does not send more traffic. PING goes
out once a second. If snapshots stop for 5 s while TCP still works, UDP is
being blocked, usually by a firewall, and the player is told so.

Every call to `connect()` or `close()` increases a "generation" number.
Callbacks from older sockets check this number and do nothing if it has
changed, so a late packet from a previous session never reaches the page
after the player reconnects.

**Render loop.** The page draws one frame on every `requestAnimationFrame`,
and skips drawing while the window is hidden. The scene (`scene.js`) is
drawn on a fixed 480 × 360 canvas for a pixel-art look, at a scale of
0.6 screen pixels per world unit. The farthest visible corner is therefore
500 units from the player's head, inside the server's 600-unit interest
radius (§3.3), so nothing on screen is ever missing from a snapshot.

`display.js` uploads that canvas to WebGL each frame and draws it across
the window with one shader, which curves the picture like a CRT and adds
scanlines. If WebGL is not available, or the GPU context is lost, the 2D
canvas is shown directly instead.

Drawing reuses its arrays from frame to frame. This avoids creating
garbage, which would otherwise trigger collection pauses. Other players'
colours come from a hash of their player id. Every client therefore gives
the same player the same colour without any colour being sent over the
network.

**Interpolation buffer.** Snapshots arrive about 20 times a second at uneven
times, and some are lost or reordered. `Timeline` (`timeline.js`) stores
up to 12 of them, ordered by server tick. It draws the world 100 ms behind
the newest snapshot, which is two snapshot intervals. At that point in time
there is normally a snapshot on each side, so each head, body segment and
heading is blended between the two. Angles are blended the short way round.

If no newer snapshot has arrived in time, the buffer holds the last one
instead of predicting ahead. A snake is therefore never drawn somewhere the
server did not put it, such as through a wall. A snapshot is dropped if it
is older than one already received, or older than the player's last
death; DEATH comes over TCP and can arrive before the UDP snapshots from
before the death. When the player respawns, the buffer is cleared, so the
snake does not appear to slide across the map to its new spawn point.

The evaluation measured the effect of this 100 ms delay. Ninety-five
percent of the gaps between usable snapshots stayed under it up to ±25 ms
of jitter. At ±50 ms of jitter, the picture would occasionally pause
(§4.6).

**Input.** The player's head is always in the centre of the screen, so the
heading is the angle from the centre to the mouse pointer. The pointer is
first mapped through the same curvature formula the shader uses. Without
that, the snake would steer increasingly wrong toward the corners of the
curved picture. Some details:
- Within 5 pixels of the centre, the heading does not change, so the snake
  does not jitter when the pointer is on the head.
- A and D, or the left and right arrow keys, turn at 3.5 radians per
  second.
- Holding the left mouse button or Space boosts. Boost is released whenever
  the window loses focus, is hidden, is paused, or the player dies,
  because the matching key-up event could otherwise be missed.

**No client-side prediction.** The client does not move its own snake ahead
of the server. That would mean keeping a second copy of the movement rules
in step with the server's. The cost is input delay: a turn appears on
screen one round trip, plus up to about 40 ms of tick and snapshot waiting,
plus the 100 ms buffer, after the player makes it. On a local network this
is about 140 ms. The latency measurements in §4.4 show how it grows on
slower networks.

**Death food.** The protocol does not mark pellets dropped by a dying
snake, so the client recognises them itself. It does this in `death-food.js`:

1. When a player dies, the client remembers that snake's last known body,
   stored in a small hash grid of 32-unit cells.
2. For the next 6 ticks, any pellet that newly appears within 18 units of
   that body is treated as death food and drawn larger.

This changes only how the pellets look. It can miss a death that happened
outside the player's view.

**Testing.** The 10 client unit tests cover:
- reordering, duplicates, loss, jitter and angle wrap in the timeline
- growing and shrinking bodies
- respawn resets
- the pointer mapping
- a real connection lifecycle

The desktop test (`npm run test:desktop`) drives the real application
against nine other players. It checks:
- steering and boosting with the mouse and keyboard
- death at the border, and respawn
- resizing, fullscreen, the pause menu, and leaving and reconnecting
- recovery from a lost WebGL context

## 4. Evaluations

We tested the game at three levels:

1. **Unit tests** that each team member wrote for their own code: protocol,
   simulation, networking and client (113 tests, `npm test`).
2. **System tests** that run the whole game with ten real players over real
   sockets and check what players see together, and what happens when
   things fail. These, with the tests of the test tools themselves, are
   37 tests (`npm run test:eval`).
3. **Performance experiments** that measure the game while we add latency,
   jitter and packet loss between the clients and the server
   (`npm run experiments`).

Every functionality and robustness test passes, and every result below
can be reproduced with the commands in §4.7.

| Area | Result |
| ---- | ------ |
| Functionality (§4.2) | 6 of 6 ten-player tests pass: join, steer, eat, die, respawn, leave |
| Robustness (§4.3) | 5 of 5 pass: a killed client is removed in about 22 ms, a hung one in 5.0 s, and other players are unaffected |
| Latency (§4.4) | RTT is twice the added one-way latency (402 ms at 200 ms); the snapshot rate does not drop |
| Loss (§4.4) | Measured loss is within 1 point of injected loss up to 30 %; UDP adds no delay, TCP's p95 adds 200 ms per retransmission |
| Jitter (§4.4) | Reordered snapshots are discarded: 34 % at ±100 ms |
| Scale (§4.4) | 32 players: 428 kbit/s per player (target under 1,000), slowest tick 6.5 ms (budget 33.3 ms) |
| Recovery (§4.4) | Back to normal within 2 s after a bad period; no disconnects in any run |

*Table 3. Results at a glance.*

### 4.1 Test tools

We wrote three tools for the evaluation. None of them changes the server,
client or protocol code.

- **Headless bots** (`tools/bots`). A bot is a full client without a window.
  It uses the same shared protocol library as the desktop client: it joins
  over TCP, sends inputs at 30 Hz and pings once a second, like the client.
  It steers toward the nearest pellet and away from the border, so it eats,
  grows, collides, dies and respawns like a real player. Dozens of bots can
  run in one process, which is how we reach ten players or more.
- **Impairment relay** (`tools/netem`). It sits between the clients and the
  server and delays, jitters or drops packets in each direction. We could
  not use Linux `tc netem`, because it needs root and our machines run macOS
  and Windows. The relay rewrites the UDP port inside WELCOME, so clients
  send their UDP traffic to it without being changed. Each UDP datagram is
  delayed by *latency ± uniform(jitter)* and dropped with probability *loss*.
  TCP cannot lose data from the application's point of view, so a "lost" TCP
  chunk is held for one extra retransmission timeout (200 ms, the Linux
  minimum) and the stream stays in order. Its random generator is seeded, so
  every run can be repeated.
- **Metrics harness** (`tools/eval`). It collects the measures in Table 4.
  To time the server's ticks, it wraps the methods of one running server
  object from outside, so the server's source code is not changed.

| Measure                | How it is measured                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------- |
| Round-trip time (RTT)  | PING/PONG timestamps, over TCP, 4 per second per bot in the experiments            |
| Input-to-ack delay     | Time from sending INPUT *n* until a snapshot's `ack` is at least *n*               |
| Snapshot rate and loss | Accepted snapshots per second; loss = gaps in the snapshot sequence numbers        |
| Stale snapshots        | Snapshots that arrive after a newer one has already arrived (reordering)           |
| Input loss             | The server's count of gaps in each client's input sequence numbers                 |
| Bandwidth              | Bytes on both sockets of each bot, per second                                      |
| Server tick time       | Wall time of each tick: simulation plus building and sending every snapshot        |

*Table 4. Measures and how they are obtained.*

**Setup.** One Apple-silicon Mac (macOS, Node.js 26.13), on loopback.
The server, relay and bots run in one process. Each experiment point uses
10 bots, a 3 s warm-up, then 15 s of measurement, unless stated otherwise.
The bots always connect through the relay, even when it adds nothing, so
every point is measured the same way. The relay's own timers add about 3 ms
to the baseline RTT.

### 4.2 Functionality

| #  | Test                                                                   | Result |
| -- | ---------------------------------------------------------------------- | ------ |
| F1 | Ten players join with unique ids; each sees the other nine by name, and the leaderboard has all ten | Pass |
| F2 | A heading sent by a player is applied by the server, acknowledged in the snapshot, and moves the snake | Pass |
| F3 | A player eats a pellet: its score rises, and another player sees the pellet disappear | Pass |
| F4 | A snake runs into another snake's body and dies: the victim gets DEATH over TCP, the other nine see it in the snapshot's death list, the snake it hit survives, and pellets appear where it died | Pass |
| F5 | The dead player respawns automatically, as a new snake away from where it crashed, 2.5 to 4.5 s later (the server's delay is 3 s) | Pass |
| F6 | A player who leaves disappears from the others' snapshots and leaderboard within one snapshot | Pass |

*Table 5. Functionality tests (`tools/eval/system.test.js`), ten players, real sockets.*

The desktop client test (`npm run test:desktop`) also plays a real game
window against nine socket peers. It checks steering, boosting, death,
respawn, leaving and reconnecting through the user interface.

### 4.3 Robustness

| #  | What we did                                                        | What happened                                                                |
| -- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| R1 | Killed a client's process with SIGKILL mid-game (no LEAVE sent)     | The OS closed its TCP socket. The server removed the player about 22 ms later, and the other nine kept receiving snapshots at more than 15/s. |
| R2 | Froze a client so that it stopped sending but kept its sockets open | The server timed it out after 5.02 s (the timeout is 5 s) and closed its connection. The others were not affected. |
| R3 | Ten players for 4 s with 50 ms latency, ±30 ms jitter and 20 % loss each way | No session was dropped (0 timeouts). Every player still received more than 11 snapshots/s, and a death was still reported over TCP. |
| R4 | Stopped the server while five players were connected                | All five clients noticed the disconnect within 2 s.                          |
| R5 | A crashed player joined again at once                               | It got a new player id, so old packets cannot control the new snake, and it played normally. |
| —  | Malformed, oversized and forged packets, input floods, and a wrong protocol version | Covered by the networking tests: the packets are dropped or rate-limited, the client is told why it was refused, and the server keeps running. |

*Table 6. Robustness tests.*

### 4.4 Performance under a bad network

**Baseline** (10 players, no impairment; the 0 % row of Table 8): 19.1 snapshots/s per player, no
loss, RTT 3.1 ms (median), input-to-ack delay 38 ms, 223 kbit/s downstream
and 4.7 kbit/s upstream per player, and a server tick time of 0.85 ms
(median) against a budget of 33.3 ms.

The 38 ms input-to-ack delay on a clean network is built into the design:
an input waits for the next tick (up to 33 ms) and then for the next
snapshot (one every 1.5 ticks).

![Latency](figures/fig-latency.svg)

*Figure 2. RTT and input-to-ack delay as one-way latency increases.*

**Latency.** RTT follows twice the one-way latency almost exactly: 52 ms at
25 ms, 202 ms at 100 ms and 402 ms at 200 ms. The input-to-ack delay is
that RTT plus 17 to 39 ms of waiting for the next tick and snapshot; the
exact amount depends on where in the tick cycle the input arrives.
Latency did not reduce the snapshot rate (19.1 to 19.7/s) or the bandwidth.
The server does the same work at any latency, so latency only delays what
players see.

![Loss](figures/fig-loss.svg)

*Figure 3. Packet loss measured from sequence-number gaps, compared with the
loss the relay injected.*

**Loss.** The loss measured from sequence numbers matches the loss injected,
in both directions. At 30 % injected loss we measured 29.6 % of snapshots
and 29.8 % of inputs lost. This shows that the protocol's sequence numbers
give a correct loss estimate. Because UDP traffic is never retransmitted,
loss lowers the snapshot rate (13.9/s at 30 %) but does not add delay: the
input-to-ack median stays at about 36 ms. A lost input does no harm,
because the next one, 33 ms later, carries the full current heading.

![TCP RTT under loss](figures/fig-loss-rtt.svg)

*Figure 4. RTT, which travels over TCP, under loss.*

TCP behaves differently. Its median RTT stays at about 3 ms up to 20 % loss,
but the 95th percentile jumps by one retransmission timeout (about 200 ms)
at 5 % loss and by two (about 400 ms) at 20 %. At 30 % loss, about half of
all round trips (1 − 0.7²) hit at least one loss, so the median rises to
153 ms as well. This is the reason for our design: steering and world state
on TCP would stall for whole retransmission timeouts, as the pings do here.
TCP carries only the handshake, the heartbeat and rare events that must not
be lost, such as DEATH and LEAVE.

![Jitter](figures/fig-jitter.svg)

*Figure 5. Share of snapshots discarded as stale under jitter, with 100 ms
base latency.*

**Jitter.** The server sends snapshots on two ticks out of every three, so
consecutive snapshots are sometimes only 33 ms apart. Once the jitter is
more than about half that gap, datagrams start to arrive out of order. The receiver keeps only
the newest snapshot, so a snapshot that arrives after a newer one is thrown
away. This is the share in Figure 5: 2.8 % at ±25 ms, 13 % at ±50 ms and 34 %
at ±100 ms. The server does the same with inputs (32 % discarded at ±100 ms).
Discarding them is correct, because a newer snapshot already describes the
world. But it means that heavy jitter works like loss: the 95th percentile
gap between usable snapshots grows from 69 ms to 169 ms. Real networks
usually reorder less than this, because their delay changes smoothly, while
our relay draws an independent delay for every packet. So Figure 5 is a
worst case.

![Bandwidth](figures/fig-players-bandwidth.svg)

*Figure 6. Downstream bandwidth per player as the number of players grows.*

![Tick time](figures/fig-players-tick.svg)

*Figure 7. Server tick time as the number of players grows.*

**Scale.** We measured 1 to 32 players (32 is the server's maximum). Every
player received 19.7 snapshots/s with no loss. Bandwidth per player grew
from 152 kbit/s to 428 kbit/s, because more snakes were in each player's
600-unit view. That is under half of our 1 Mbit/s target. The largest
snapshot was 6,457 bytes, a tenth of the 65,507-byte UDP limit. The
median tick time rose from 0.16 ms to 3.1 ms (5.5 ms at the 99th
percentile). No tick in any run went over the 33.3 ms budget. The slowest
tick at 32 players took 6.5 ms, so the server had about five times the
capacity it needed. These times include the bots and relay running on the
same CPU, so they are an upper bound.

![Recovery: snapshot rate](figures/fig-phases-rate.svg)

*Figure 8. Snapshot rate per player over 30 s: 10 s clean, 10 s with 100 ms
latency, ±20 ms jitter and 10 % loss, then 10 s clean again.*

![Recovery: RTT](figures/fig-phases-rtt.svg)

*Figure 9. Mean RTT over the same 30 s.*

**Recovery.** We kept ten players connected while the network went from
clean to bad and back to clean. During the bad phase, players received
16.8 to 18.8 snapshots/s and the mean RTT was 214 to 261 ms. Within two
seconds of the network clearing, the RTT was back to 3 ms and the snapshot
rate to 19 to 20/s. No player was disconnected. The game needs no
reconnection or reset after a bad period.

### 4.5 Full results

Tables 7 to 10 give every measured point of the four sweeps. Rates and
bandwidth are means over the connected players; percentiles pool every
player's samples. Each point is 15 s of measurement after a 3 s warm-up.
The same data, with more columns, is in `docs/report/evaluation/` as CSV
files.

| Latency (ms) | Snapshots/s | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) | Down (kbit/s) |
| --: | --: | --: | --: | --: | --: |
| 0 | 19.1 | 3.8 | 5.3 | 38.2 | 236 |
| 25 | 19.6 | 52.1 | 53.4 | 69.6 | 249 |
| 50 | 19.3 | 102.3 | 104.5 | 121.9 | 258 |
| 100 | 19.5 | 202.1 | 205.8 | 241.2 | 238 |
| 150 | 19.7 | 302.3 | 304.7 | 339.1 | 271 |
| 200 | 19.6 | 402.3 | 405.9 | 440.9 | 241 |

*Table 7. Latency sweep: ten players, one-way latency added in each direction. No packets were lost.*

| Loss % | Snapshots/s | Snapshot loss % | Input loss % | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) | Down (kbit/s) |
| --: | --: | --: | --: | --: | --: | --: | --: |
| 0.0 | 19.1 | 0.0 | 0.0 | 3.1 | 4.8 | 37.9 | 223 |
| 1.0 | 18.9 | 1.0 | 0.9 | 3.4 | 6.2 | 37.8 | 203 |
| 5.0 | 18.5 | 5.2 | 5.0 | 2.9 | 202.1 | 36.4 | 215 |
| 10.0 | 17.5 | 10.8 | 9.9 | 3.1 | 202.9 | 37.0 | 203 |
| 20.0 | 15.8 | 19.6 | 19.9 | 3.5 | 400.8 | 35.5 | 213 |
| 30.0 | 13.9 | 29.6 | 29.8 | 152.6 | 401.9 | 35.7 | 195 |

*Table 8. Loss sweep: ten players, UDP loss in each direction (a lost TCP chunk waits 200 ms).*

| Jitter (± ms) | Stale % | Gap p95 (ms) | Snapshots/s | Input loss % | RTT p50 (ms) | RTT p95 (ms) | Input→ack p50 (ms) |
| --: | --: | --: | --: | --: | --: | --: | --: |
| 0 | 0.0 | 69 | 19.8 | 0.0 | 201.7 | 204.0 | 236.5 |
| 10 | 0.0 | 78 | 20.0 | 0.0 | 201.3 | 215.7 | 215.6 |
| 25 | 2.8 | 94 | 19.5 | 5.3 | 202.4 | 235.2 | 216.5 |
| 50 | 13.3 | 117 | 17.4 | 20.0 | 200.5 | 267.3 | 199.1 |
| 100 | 34.0 | 169 | 13.2 | 31.8 | 204.6 | 338.1 | 143.6 |

*Table 9. Jitter sweep: ten players, 100 ms one-way latency plus jitter. Stale = arrived after a newer snapshot and was discarded; input loss counts reordered inputs the server discarded.*

| Players | Snapshots/s | Down (kbit/s) | Mean snapshot (B) | Largest snapshot (B) | Ticks/s | Tick p50 (ms) | Tick p99 (ms) | Tick max (ms) |
| --: | --: | --: | --: | --: | --: | --: | --: | --: |
| 1 | 19.7 | 152 | 966 | 1,281 | 29.5 | 0.16 | 0.28 | 0.32 |
| 5 | 19.7 | 167 | 1,057 | 1,556 | 29.5 | 0.39 | 0.54 | 0.73 |
| 10 | 19.7 | 233 | 1,481 | 2,383 | 29.5 | 0.85 | 1.28 | 1.67 |
| 20 | 19.7 | 342 | 2,167 | 4,452 | 29.6 | 1.96 | 2.72 | 3.04 |
| 32 | 19.7 | 428 | 2,723 | 6,457 | 29.6 | 3.15 | 5.48 | 6.54 |

*Table 10. Scale sweep: clean network, 1 to 32 players (the server's maximum). Upstream was 4.9 kbit/s per player at every size.*

### 4.6 Findings and limitations

- **Goal G3 is met.** We measured RTT, snapshot rate, packet loss,
  bandwidth and server tick time with up to 200 ms latency, 30 % loss,
  ±100 ms jitter and 32 players. The game kept running in every case, with
  no false disconnects.
- **The tick rate is 28.7 to 30.1 Hz, not exactly 30.** The simulation uses
  `setInterval`, which runs slightly slow. Snapshots follow the ticks, so
  players get 19.1 to 20.0 snapshots/s instead of a steady 20. The
  simulation's own timing test already accepts 28 to 32 Hz. A loop that
  corrects for drift would fix this.
- **TCP head-of-line blocking is real.** With 5 % loss, about one ping in
  twenty took 200 ms longer. This supports our choice to send inputs and snapshots
  over UDP.
- **Heavy jitter becomes loss.** Because only the newest snapshot is used,
  reordered packets are discarded; at ±100 ms of jitter, a third of the
  snapshots are wasted.
- **The client's 100 ms interpolation delay suits up to about ±25 ms of
  jitter.** The client draws the world 100 ms behind the newest snapshot
  and holds the last frame if nothing newer has arrived. The 95th
  percentile gap between usable snapshots is 94 ms at ±25 ms of jitter, so
  the client almost never runs dry. At ±50 ms it is 117 ms: more than one gap
  in twenty is longer than the delay, and the picture pauses briefly. A longer delay would
  hide this, at the cost of showing everything later.
- **Limitations.** All runs used loopback on one machine, so they show the
  effect of the conditions we injected, not of a real wide-area network.
  The relay's jitter is independent for each packet, and its TCP loss is a
  model of retransmission rather than real packet drops. Tick times include
  the CPU load of the bots and relay.

### 4.7 Reproducing the results

```bash
npm run test:eval      # bots, relay, harness and system tests (about 20 s)
npm run experiments    # every sweep (about 7 min), then the figures
npm run charts         # redraw the figures and tables from the saved results
npm run scenario -- --players 10 --latency 50 --jitter 10 --loss 0.05 --duration 20
```

The raw results are in `docs/report/evaluation/` (`results.json`, and one
CSV file per sweep). The figures are in `docs/report/figures/`.

## 5. Compile and Usage

A shorter version of this guide is in the repository's `README.md`.
JavaScript needs no compile step: installing the dependencies is the whole
build. We checked
every step below on a fresh copy of the repository.

### Requirements

- **Node.js 22 or later.** npm is included with Node.js. We developed on
  Node.js 26.
- **macOS, Windows or Linux.**
- **An internet connection** for the first install and the first launch of
  the client. The first time the client starts, it downloads the Electron
  runtime, about 260 MB unpacked.
- **TCP port 4000 and UDP port 4001** free on the server machine, and
  allowed through its firewall if players connect from other machines.

### 1. Install

From the project folder (unzipped, or `git clone`d):

```bash
npm install
```

### 2. Start the server

```bash
npm start
```

The server prints `Server listening: TCP 4000, UDP 4001`. Leave it running,
and stop it with Ctrl+C.

To use other ports:

```bash
TCP_PORT=5000 UDP_PORT=5001 npm start               # macOS / Linux
$env:TCP_PORT=5000; $env:UDP_PORT=5001; npm start   # Windows PowerShell
```

If a port is already taken (usually by a server that is already running),
the server says so and exits.

### 3. Start the client and play

In a second terminal:

```bash
npm run client
```

The first launch prints `Downloading Electron binary...` and takes a
little longer. In the window:

1. Type a nickname (optional), and press **Change skin** to pick a colour.
2. To join a server on another machine, open **Server connection** and
   enter its IPv4 address or hostname, optionally followed by `:port`
   (for example `192.168.1.20` or `192.168.1.20:5000`). The default is
   `127.0.0.1:4000`, the server on this machine. The client learns the UDP
   port from the server, so only the TCP port is ever entered.
3. Press **Play**.

| Action        | Control                                       |
| ------------- | --------------------------------------------- |
| Steer         | Move the mouse; the snake heads toward it     |
| Steer (keys)  | A / D, or the left and right arrow keys       |
| Boost         | Hold the left mouse button or Space (costs length) |
| Pause menu    | Escape (with Resume and Leave game)           |
| Fullscreen    | F11                                           |

*Table 11. Client controls.*

Eat pellets to grow. Touching another snake's body, or leaving the world
across its border, kills your snake. You respawn automatically after 3 s. The leaderboard, your
score and a minimap are on screen. The client remembers the server
address, nickname, skin and window size.

### 4. Add more players

Several copies of the client can connect at once, from this machine or
others. To fill the game without more people, start headless bots, which
are real clients without a window:

```bash
npm run bots -- --count 9     # nine bots join the server on 127.0.0.1:4000
```

Add `--port P` for a server on another port, or `--host H` for another
machine. Stop the bots with Ctrl+C; each one prints what it measured.

### 5. Run the tests

```bash
npm test             # 113 unit and integration tests, about 6 s
npm run test:eval    # 37 system tests with ten players, about 20 s
npm run test:desktop # opens the real client window and drives it automatically
```

`npm test` and `npm run test:eval` start their own servers on free ports,
so they do not conflict with a server that is already running.
`test:desktop` saves screenshots and a recording to `artifacts/`.

### 6. Play over a bad network (optional)

The impairment relay from §4.1 sits between the clients and a running
server and adds delay, jitter and loss:

```bash
npm run relay -- --latency 100 --jitter 20 --loss 0.05
```

Then connect the client to `127.0.0.1:5000` (in **Server connection**), or
the bots with `npm run bots -- --port 5000`. To repeat all of the
measurements in §4, run `npm run experiments`, which takes about 7 minutes.

### Troubleshooting

| Message in the client                               | What it means and what to do |
| --------------------------------------------------- | ---------------------------- |
| `Cannot connect: ECONNREFUSED`                      | No server at that address and port. Start it with `npm start`, or check the address. |
| `Connection timed out. Check the server and both ports.` | The server did not answer within 6 s. Check the address, and that the firewall allows TCP 4000. |
| `No game snapshots. Check UDP access.`              | TCP works but UDP does not. Allow UDP 4001 through the server's firewall. |
| `Server refused: server_full`                       | The server already has 32 players. |
| `Use a hostname or IPv4 address, optionally :port.` | The server address is not in the form `host` or `host:port`. |

*Table 12. Connection errors and fixes.*

The project can also be packaged as a standalone Windows application with
`npm run package`, which writes it to `dist/Slither-win32-x64`. Only the
client is packaged. The server still runs with `npm start`.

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
