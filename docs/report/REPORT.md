# Team 17: A Slither.io-style Multiplayer Game

**CS 4390 Final Project · Group 17 · December 2026**

Bhuvi Thiriveedhi, Joseph Botros, Ronak Chavva, Soha Amjad, Yash Shah

## 1. Motivation

Real-time multiplayer games are among the most demanding everyday uses of a
network. Snakes in our game move at 120 world units per second, so a
quarter-second delay is enough for a player to steer into a body their
screen said was not there. Yet the network guarantees nothing: packets are
delayed by varying amounts (jitter), lost, or reordered.

A Slither.io-style game shows this problem at a manageable size. Each
player sends only two inputs, a direction and a boost button. Those inputs
act on a shared world of many snakes and hundreds of pellets, so every
player must see the same world. No player may cheat by reporting their own
position, and movement must look smooth even when the network misbehaves.

We chose this project because it forces the central decisions of networked
application design:
- which data must arrive reliably, and which only needs to be fresh
- how much state to send, and how often
- how a receiver tells a stale packet from a current one

Video calls, collaborative editors and remote-control and telemetry systems
face the same questions.

## 2. Project Goals

| Goal | Measurable target | Result |
| ---- | ----------------- | ------ |
| **G1.** A working game: authoritative server, desktop client, at least 10 players who can join, steer, boost, eat, grow, die, respawn and leave | 10 simultaneous players; 30 ticks/s simulation; about 20 snapshots/s per player; a crashed client removed within 5 s | **Met.** 10 players (and up to 32) at 19.1–19.7 snapshots/s; a killed client removed in about 22 ms, a hung one in 5.0 s (§4) |
| **G2.** A written application-layer protocol, implemented once in a library shared by server, client and bots | Every message specified and unit-tested | **Met.** `common/protocol/PROTOCOL.md`, 11 unit tests (§3.3) |
| **G3.** Measured behaviour under a bad network | Downstream bandwidth under 1 Mbit/s per player; round-trip time (RTT), loss and snapshot rate measured under latency, jitter and loss | **Met.** 223–233 kbit/s per player with 10 players, 428 kbit/s with 32; tested up to 200 ms latency, 30 % loss and ±100 ms jitter with no disconnects (§4.3) |

*Table 1. Goals, targets and results.*

Everything we planned was completed. Out of scope: running more than one
server, accounts, encryption, and client-side prediction.

## 3. Application Design and Implementation

### 3.1 Architecture

![Component diagram](component-diagram.svg)

*Figure 1. High-level components. The impairment relay is used only in
tests.*

- The **desktop client** sends a heading and a boost flag 30 times a
  second. It draws the snapshots it receives, interpolating between them.
- **Bot clients** do the same without a window, so that tests can run ten
  or more players.
- The server's **networking layer** owns sockets and sessions. It turns UDP
  inputs into an input queue. After each tick, it builds a separate
  snapshot for each player, holding only what is near that player.
- The **simulation** never touches a socket. It applies the inputs,
  advances the world 30 times a second, and hands the new state to the
  networking layer.
- The **shared protocol library** (`common/protocol`) is the only code that
  converts messages to and from bytes. The server, client and bots all use
  it.

### 3.2 Network protocols used

Each client holds one TCP connection and exchanges UDP datagrams on a
second port. The server uses TCP 4000 and UDP 4001. Each message is sent on
whichever transport suits what happens when it arrives late.

- **TCP** carries the handshake and rare events that must not be lost: JOIN,
  WELCOME, JOIN_ERROR, PING/PONG, DEATH and LEAVE. Nagle's algorithm is
  switched off, so these small messages are not held back.
- **UDP** carries INPUT and SNAPSHOT, which are nearly all of the traffic.
  Each one replaces the one before it. Over TCP, one lost snapshot would
  hold back every later one until it was retransmitted (head-of-line
  blocking), and the game would freeze. Over UDP the receiver simply uses
  the next one. Our measurements confirm the difference (§4.3).

The server protects itself in several ways:
- A TCP connection must send JOIN within 5 s, and may send at most 20
  messages per second (with bursts of up to 40).
- Every UDP datagram goes through checks, cheapest first:
  1. size (at most 512 bytes)
  2. that it decodes as an INPUT
  3. a valid session token
  4. a per-player rate limit (a token bucket of 90 inputs per second; a
     client sends 30)
  5. that its sequence number is newer than the last one
  6. that its values are valid, checked by the simulation

  Snapshots go to the address the player's inputs come from, which still
  works behind a router that rewrites addresses (NAT). A packet with a
  forged source address cannot redirect another player's snapshots without
  that player's secret token.
- A session ends on LEAVE, or when its TCP connection closes. It also ends
  after 5 s of silence; the client's PING once a second keeps a quiet player
  alive.

### 3.3 Application-layer protocol design

The full specification is `common/protocol/PROTOCOL.md`.

```
Client                                      Server
  | --- JOIN (nickname) ----------------------> |  version check, spawn snake
  | <--- WELCOME (id, token, UDP port, rates) - |  or JOIN_ERROR, then close
  | === INPUT (UDP, 30/s) ====================> |  first one registers our UDP address
  | <=================== SNAPSHOT (UDP, 20/s) = |  nearby world, last input applied
  | --- PING (TCP, 1/s) ----------------------> |
  | <------------------------------ PONG ----- |  same timestamp back -> RTT
  | <------------------------------ DEATH ---- |  respawn is automatic
  | --- LEAVE --------------------------------> |  or 5 s of silence
```

**Format.** Messages are **binary**. Each one starts with a version byte
and a type byte, followed by fixed-layout fields in big-endian order. On
TCP, which is a byte stream, each message is preceded by a 2-byte length.
On UDP, one datagram is one message.

Binary snapshots measured 4.5 times smaller than the same snapshots in JSON:
1,442 B against 6,545 B on average with ten players. That is about
231 kbit/s per player instead of 1.05 Mbit/s.

WELCOME gives the client a random 8-byte **token**, which every INPUT must
carry. UDP has no connections, so the token is what ties a datagram to a
session, and it stops one player from steering another player's snake.

| Type | Message    | Dir.  | Channel | Body                                                              | Bytes |
| ---- | ---------- | ----- | ------- | ----------------------------------------------------------------- | ----- |
| 1    | JOIN       | C→S | TCP     | nickname (length-prefixed string)                                 | 3 + name |
| 2    | WELCOME    | S→C | TCP     | player id, token (8 B), UDP port, tick rate, snapshot rate, world size | 33 |
| 3    | JOIN_ERROR | S→C | TCP     | reason: server_full, no_spawn_space, bad_version                  | 3 |
| 4    | INPUT      | C→S | UDP     | token, seq (u32), heading (f32, radians), boost flag              | 19 |
| 5    | SNAPSHOT   | S→C | UDP     | seq, tick, ack (last input applied), alive flag; nearby snakes (id, name, position, heading, score, body points), nearby pellets, top-10 leaderboard, recent deaths | 22 + content |
| 6/7  | PING/PONG  | C↔S | TCP     | timestamp (f64); PONG echoes it                                   | 10 |
| 8    | DEATH      | S→C | TCP     | tick (u32)                                                        | 6 |
| 9    | LEAVE      | C→S | TCP     | none                                                              | 2 |

*Table 2. Messages.*

**Sequence numbers.** INPUT and SNAPSHOT each carry a 32-bit sequence number,
counted separately for each client:
- A receiver accepts only numbers newer than any it has already seen, so
  duplicates and late (reordered) packets are dropped. Acting on an old
  input or snapshot would move a snake backwards in time.
- A gap in the numbers is counted as loss, which gives a loss estimate with
  no extra traffic.
- Numbers are compared modulo 2^32, so the counter can wrap past its
  maximum safely.

Each snapshot also carries `ack`, the highest input number the server has
applied, which lets a client measure how long its inputs take to take
effect.

**Robustness.**
- A malformed message (truncated, unknown type, or with extra bytes) always
  decodes as "invalid" and never crashes the receiver. An invalid UDP
  datagram is dropped. An invalid TCP message closes the connection, because
  the byte stream can no longer be split into messages.
- Any change to the message layout raises the version byte. A client of
  another version is told `bad_version` instead of being silently dropped.

### 3.4 Key data structures and algorithms

**Fixed-step tick loop.** The simulation runs 30 ticks a second. Each tick
advances the world by exactly 1/30 s, which keeps movement deterministic and
testable. A tick does these steps in order:
1. apply each player's newest input
2. respawn snakes whose 3 s wait is over
3. move every snake
4. detect collisions and kill the snakes that crashed, dropping pellets
   where their bodies were
5. let snakes eat nearby pellets
6. top the pellets back up to 200

Checking collisions before eating means a snake that has just crashed
cannot eat in that tick.

**Data structures.**
- **Snakes and pellets** are stored in Maps keyed by id, so joining, dying,
  leaving and eating each take constant time.
- **Inputs** are stored in a Map with one slot per player, not a queue.
  Only the newest heading matters, so a flood of inputs cannot grow a
  backlog.
- **A snake's body** is an array of points, head first, with a maximum spacing of 10 units between adjacent segments.
  Growing adds a point at the tail and boosting removes one, so neither shifts the rest of the array.
- Each point follows the one ahead of it: once it is more than 10 units
  away, it is pulled toward it ("follow the leader"). This keeps the body a
  fixed length without storing the head's whole path.

**Snake movement and boosting.** The server calculates movement using the snake's current heading, speed, and fixed time step. 
Turning is limited to 2π radians per second to prevent instant sharp turns. 
The snake always turns toward its target heading using the shortest angular direction. 
Boosting increases movement speed but removes one body segment every 0.5 seconds. 
A minimum body length prevents the snake from shrinking indefinitely. 
The boost timer also carries over between short boosts so players cannot avoid the 
length cost by repeatedly tapping the boost button.

**Collision detection with a spatial grid.** A snake dies if its head comes
within 10 units of another snake's body, or if it leaves the 2000 × 2000
world. Comparing every head with every body point would cost
(snakes × total points) checks per tick, and that grows as snakes grow.
Instead, all body points are placed once per tick into a grid of 50-unit
cells, stored as a Map from cell to points. Each head then checks only the
points in the cells around it, at most 4.

All collisions are collected in a Set before any snakes are marked as dead. 
This prevents the order of player updates from affecting collision results. 
Self-collisions are ignored, while head-to-head collisions eliminate both snakes. 
The spatial grid is rebuilt every tick because the positions of the snakes continuously change.

**Safe spawning and respawning.** When a player joins, the server searches for a random spawn 
location within the world boundaries. Every segment of the new snake must be more than 30 units 
away from existing living snakes. The server attempts up to 100 locations to prevent an endless search. 
After death, a player waits 3 seconds before respawning with the same player ID, initial body length, 
and a score of zero. If no safe location is available, the server retries after one second.

**Pellet consumption and scoring.** A snake consumes a pellet when its head is within 15 units of it. The pellet is removed from the world, and the snake's length and score increase based on the pellet's value. When a snake dies, its body segments within the world boundaries are converted into food pellets. The server maintains a minimum of 200 pellets and generates a leaderboard by sorting living players by score in descending order.

**Interest management.** Each player's snapshot holds only the snakes with
any body point within 600 units of that player's head, and the pellets
within the same radius. The client's view reaches 500 units, so everything
on screen is always included. Filtering keeps snapshot size proportional to
what one player can see: 2.7 KB on average with 32 players (§4.3).

**Client interpolation buffer.** Snapshots arrive about 20 times a second at
uneven times. The client keeps the most recent ones, ordered by server tick,
and draws the world 100 ms (two snapshot intervals) behind the newest. At
that moment there is normally a snapshot on each side, so positions are
blended between the two and movement looks smooth. If no newer snapshot has
arrived, the client holds the last one instead of guessing ahead, so it
never draws a snake where the server did not put it.

## 4. Evaluations

We tested at three levels:
- 113 unit and integration tests, one suite per component (`npm test`)
- 37 system tests that run the whole game with ten players over real
  sockets (`npm run test:eval`)
- performance measurements under injected latency, jitter and loss

All tests pass.

**Test tools.** We wrote three tools for testing, none of which changes the
game's code:
- **Headless bots** are full clients without a window, built on the shared
  protocol library. They steer toward pellets, so they eat, collide, die
  and respawn like players. They also record RTT, snapshot rate and loss,
  and bandwidth.
- **An impairment relay** sits between clients and server and delays,
  jitters or drops packets in each direction. It let us run measurements
  on macOS and Windows, where Linux `tc netem` is not available.
- **A metrics harness** times every server tick.

All measurements ran on one Mac, over loopback, with 10 bots unless stated
otherwise. We also played the game on a real network (§4.3).

### 4.1 Functionality

| # | Test (ten players, real sockets) | Result |
| - | -------------------------------- | ------ |
| F1 | Players join with unique ids; each sees the other nine by name, and all ten are on the leaderboard | Pass |
| F2 | A heading sent by a player is applied, acknowledged in the snapshot, and moves the snake | Pass |
| F3 | A player eats a pellet: its score rises, and another player sees the pellet disappear | Pass |
| F4 | A snake hits another's body and dies: the victim gets DEATH, the others see the death, and pellets appear where it died | Pass |
| F5 | The dead player respawns automatically, 2.5 to 4.5 s later (the server's delay is 3 s) | Pass |
| F6 | A player who leaves disappears from the others' snapshots and leaderboard | Pass |

*Table 3. Functionality tests.*

An automated desktop test also drives the real client window: steering,
boosting, death, respawn, leaving and reconnecting.

### 4.2 Robustness

| # | What we did | What happened |
| - | ----------- | ------------- |
| R1 | Killed a client's process mid-game, so it sent no LEAVE | The OS closed its socket, and the server removed the player in about 22 ms. The other nine were unaffected. |
| R2 | Froze a client, so it sent nothing but kept its sockets open | The server timed it out after 5.02 s |
| R3 | Ran ten players for 4 s with 50 ms latency, ±30 ms jitter and 20 % loss | No one was disconnected. Every player received over 11 snapshots/s, and a death was still delivered. |
| R4 | Stopped the server | All clients noticed within 2 s |
| R5 | A crashed player rejoined | It received a new player id, so packets from its old session cannot affect it |
| R6 | Sent malformed, oversized and forged packets, floods, and a wrong protocol version | The packets were dropped or rate-limited, the wrong version was refused with its reason, and the server kept running |

*Table 4. Robustness tests.*

### 4.3 Performance under a bad network

With no impairment, each player received 19.1 snapshots/s. RTT was 3 ms,
downstream bandwidth was 223 kbit/s, and a server tick took 0.85 ms against
a budget of 33.3 ms. An input took 38 ms to take effect, most of it spent
waiting for the next tick and snapshot.

![Latency](figures/fig-latency.svg)

*Figure 2. RTT and input-to-acknowledgement delay as one-way latency grows.*

**Latency** delays what players see, but changes nothing else. RTT is twice
the added one-way latency (402 ms at 200 ms). The snapshot rate (19.1 to
19.7/s) and bandwidth do not change.

![TCP RTT under loss](figures/fig-loss-rtt.svg)

*Figure 3. RTT (measured over TCP) under packet loss.*

**Loss** behaves very differently on the two transports, which supports
sending game data over UDP:
- **UDP:** Loss lowers the snapshot rate (13.9/s at 30 % loss) but adds no
  delay; the median time for an input to take effect stays at about 36 ms.
  The loss measured from sequence numbers matched the injected loss to
  within 1 percentage point, up to 30 %.
- **TCP:** Every lost segment waits for a retransmission. From 5 % loss,
  the 95th-percentile RTT jumps by about 200 ms per retransmission.

**Jitter** reorders packets, and the receiver discards any packet that
arrives after a newer one. Snapshots are sometimes only 33 ms apart, so
reordering starts at about ±17 ms of jitter. At ±25 ms, 2.8 % of snapshots
were discarded, and at ±100 ms, 34 %. The client's 100 ms buffer hides
jitter up to about ±25 ms. Beyond that, the picture pauses briefly at
times.

![Bandwidth](figures/fig-players-bandwidth.svg)

*Figure 4. Downstream bandwidth per player as the number of players grows.*

**Scale.** Each player kept receiving 19.7 snapshots/s, from 1 player up to
the server's maximum of 32. With 32 players:
- bandwidth was 428 kbit/s per player, under the 1 Mbit/s target
- the largest snapshot was 6,457 bytes
- the slowest tick took 6.5 ms, about a fifth of the 33.3 ms budget

![Recovery](figures/fig-phases-rtt.svg)

*Figure 5. Mean RTT while the network goes from clean to bad (100 ms,
±20 ms, 10 % loss) and back.*

**Recovery.** Ten players stayed connected through a 10-second bad period.
RTT and snapshot rate returned to normal within 2 s of the network clearing,
with no reconnection.

**Real network.** We also played on three laptops on the same Wi-Fi
network, with Linux `tc netem` on the server adding delay, jitter and loss.
We judged these runs by watching gameplay, the server log, and the RTT from
PING/PONG, rather than measuring them:
- On normal Wi-Fi, all three players stayed in sync, with no visible lag.
- With 100 ms of added delay, the game was still playable. Turns felt
  slightly late, but nothing broke.
- With ±30 ms of jitter, snakes first stuttered and sometimes jumped
  backward. The 100 ms interpolation buffer and the sequence numbers that
  drop old snapshots fixed this.
- With 5 % loss, the effect was barely noticeable, because each snapshot
  carries the full state and the next one covers a lost one.
- When we closed a client, its snake at first froze in place. The 5 s
  timeout now removes it.

**Findings and limitations.**
- The game met every target, with no false disconnects under any condition
  we tested.
- The server ticks at 28.7 to 30.1 Hz rather than exactly 30, because the
  timer it uses (`setInterval`) runs slightly slow.
- The measured runs used loopback on one machine, so they show the effect
  of the conditions we injected. The Wi-Fi test covered a real local
  network, but only by observation, and neither covered a wide-area
  network.

The raw data is in `docs/report/evaluation/`.

### 4.4 Server simulation evaluation

The server simulation was tested independently from the networking and client components. 
All 76 simulation tests passed, covering movement, turning, boosting, pellet consumption, collision 
detection, spatial grid operations, safe spawning, respawning, scoring, and input validation.

A timing test measured 147 ticks over approximately 5 seconds, resulting in an actual 
tick rate of 29.39 Hz against the target of 30 Hz.

The simulation was also benchmarked using four player configurations, with 3,000 ticks measured per configuration.

| Players configured | Average tick (ms) | Slowest tick (ms) | Ticks over budget |
|---:|---:|---:|---:|
| 10 | 0.0388 | 0.6170 | 0 |
| 25 | 0.1832 | 0.9060 | 0 |
| 50 | 0.7382 | 8.8228 | 0 |
| 100 | 3.3566 | 9.0097 | 0 |

At 30 Hz, each tick has a processing budget of 33.33 ms. None of the 12,000 measured ticks exceeded this budget. 
These results show that the simulation handled the tested workloads efficiently.

The benchmark measures only the simulation and does not include network communication or client rendering. 
Therefore, these results do not establish that the complete multiplayer application supports 100 simultaneous connected players.

The tests and benchmark can be reproduced using:

```
node --test server/sim/*.test.js
node server/sim/benchmark.js
```

## 5. Compile and Usage

`README.md` gives the same steps. JavaScript needs no compile step:
installing the dependencies is the build. We checked every step on a fresh
copy of the repository.

**Requirements:**
- Node.js 22 or later, on macOS, Windows or Linux
- internet access the first time the client starts, when it downloads the
  Electron runtime (about 260 MB)
- TCP port 4000 and UDP port 4001 allowed through the firewall, if players
  connect from other machines

**Steps:**

1. **Install:** from the project folder, run `npm install`.
2. **Start the server:** run `npm start`. It prints
   `Server listening: TCP 4000, UDP 4001`. To use other ports, run
   `TCP_PORT=5000 UDP_PORT=5001 npm start` on macOS or Linux, or
   `$env:TCP_PORT=5000; $env:UDP_PORT=5001; npm start` in Windows
   PowerShell.
3. **Start a client:** in another terminal, run `npm run client`. Enter a
   nickname and press **Play**. To join a server on another machine, open
   **Server connection** and enter its address, for example `192.168.1.20`
   or `192.168.1.20:5000`.
4. **Play:**
   - the mouse steers; A/D or the arrow keys also steer
   - hold the left button or Space to boost
   - Escape pauses, and F11 toggles fullscreen

   Eat pellets to grow. Hitting another snake or the world's border kills
   you, and you respawn after 3 s.
5. **Add players (optional):** run `npm run bots -- --count 9` to add nine
   headless players.
6. **Run the tests:** run `npm test` (113 tests) and `npm run test:eval`
   (37 tests).

**If the client cannot connect,** check that the server is running and
the address is right, and that the server's firewall allows TCP 4000 and
UDP 4001. The message `No game snapshots` means that UDP is blocked.
