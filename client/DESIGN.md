# Role 4: desktop client

The client presents the existing authoritative Slither simulation in a resizable
Electron window. It sends heading and boost requests and draws server snapshots;
it does not decide collisions, food ownership, score, or respawn.

## Processes and transport

Electron main owns one TCP connection and one connected UDP socket. The sandboxed
renderer accesses only connect, leave, input, fullscreen, and event subscriptions
through a context-isolated preload. IPC checks the sending frame. Navigation and
new windows are blocked. No Node APIs are exposed to the page.

`electron/connection.js` uses the shared binary protocol library
(`common/protocol`), keeping its event interface separate from rendering.
Snapshot ordering uses the protocol's per-client snapshot sequence number. Join and lifecycle messages use TCP; inputs and snapshots
use UDP. The client immediately sends an input to establish the UDP reply path.
Input packets run at 30 Hz independently of display refresh, with a sequence
that persists across respawns. TCP pings run every second. Five seconds without
snapshots closes the session with an actionable connection message. Leaving,
cancelling, reconnecting and closing dispose sockets and timers; generation
checks keep old callbacks from changing a new session.

## Movement and camera

The bounded timeline rejects stale and duplicate ticks, samples about 100 ms
behind the newest server timeline and interpolates positions, angles and body
points. Angles wrap through the shortest arc. Growth uses existing tail points
until the following snapshot; shrinking clamps indices safely. Missing data
holds the last frame rather than extrapolating collisions. A one-second gap
shows a connection warning. Reliable death ticks suppress delayed living
snapshots. Alive transitions reset the buffer so respawn cannot move a snake
across the arena. Camera position follows the presented head directly.

There is no local movement prediction. That avoids maintaining a second copy
of Role 1's changing movement rules. Input consequently includes the playout
delay; high-latency responsiveness still needs team testing. The 100 ms delay is
a starting choice, not a measured optimum for WAN jitter.

## Pixels and CRT

An opaque 480 x 360 Canvas 2D scene draws PNG atlas sprites, baked pellet halos,
a repeating world-anchored hex tile and an original 5 x 7 bitmap alphabet. This
resolution keeps the ten-row leaderboard readable. At 0.6 pixels/world-unit,
the farthest visible corner is 500 units away, leaving margin within the current
600-unit interest filter. Letterboxing preserves 4:3 on arbitrary windows.

One WebGL pass uploads the small scene texture and applies radial barrel
distortion, scanlines, a restrained phosphor mask, two-tap highlight glow and
edge darkening. There are no per-pellet blur filters or full-resolution bloom
buffers. Output density is capped at 2x. Nearest texture sampling preserves
authored pixels. CRT is always enabled. Context loss temporarily displays the
unfiltered Canvas 2D image, with restoration rebuilding GL resources.

The shader maps output UV to source UV as `p * (1 + 0.09 * dot(p,p))`, where
`p` is normalized to -1 through 1. Pointer input uses exactly that mapping after
subtracting letterbox offsets and window scaling. A small head dead zone keeps
the last valid direction. Blur, visibility loss, death and menus clear held
boost. HTML menu controls are styled native inputs; they remain outside the
curved framebuffer for reliable focus and accessibility.

Menus use an OpenType version of the same original bitmap alphabet as the HUD,
generated offline alongside the PNG font. Lobby camera scroll, stationary food,
and the preview snake's sampled path use one distance value. Expanded connection
controls move the preview lower to keep feedback readable.

## Compatibility checklist

| Feature         | Client behavior / dependency                                       |
| --------------- | ------------------------------------------------------------------ |
| Arena           | Draws actual square bounds, including dangerous outside region     |
| Respawn         | Honest automatic return message, no unsupported replay command     |
| Nickname / skin | Saved locally; other players use deterministic ID colors           |
| Score / length  | Labels score and segment count separately                          |
| Leaderboard     | Uses supplied top ten; rank omitted outside that list              |
| Minimap         | Square arena and local position only, no invented enemy radar      |
| Boost           | Shows server boosting; food shedding remains Role 1 work           |
| Food effects    | Visual suction only; observed death drops rendered larger          |
| Coils           | Authoritative body positions; tighter movement remains Role 1 work |
| Death           | No fabricated killer or death cause                                |
| Sound           | No audio or soundtrack added                                       |

## Verification and remaining work

`npm test` includes real adapter lifecycle tests and deterministic tests of
reordering, duplicates, loss, jitter, angle wrap, long/growing/shrinking bodies,
respawn resets, scaled coordinates and CRT mapping. The desktop fixture tests
ten real sessions, mouse and keyboard boost, blur release, permanent CRT,
resize steering, fullscreen, minimize/restore, menu, authoritative boundary
death, respawn, leave/reconnect, errors and long-body/dense-food rendering.
It records the actual app and saves screenshots plus timing/traffic metrics.

Known server baseline: its wall-clock tick-frequency test fails on this machine
at roughly 22-25 Hz against its 28 Hz minimum. Simulation behavior was not changed;
only requested handoff comments were added. The final full suite passed 95 of 96
tests. Its only failure was the existing server tick-frequency check, which ran
at 21.94 Hz during this audit. All ten client tests passed.

Localhost verification is not a WAN impairment study. Live delayed/lost UDP,
other-machine/firewall behavior, packaging on another machine and a separate
human visual review remain unverified. Large JSON snapshots need Role 2/3
attention: the ten-player dense-body fixture reaches about 52 KB per datagram,
which is under the UDP limit but fragmentation-prone on real networks.
Current timing and traffic measurements are in `artifacts/verification.json`,
including automation/video overhead on this machine. Windows packaging succeeded.
No exact original-game parity or NES hardware emulation is claimed.

Death food sizing is a client fallback: after a supplied death event, new pellets
near that snake's last observed body render larger. This changes no food values
or pickup rules. It cannot identify drops from a death that happened outside
the client's view, and proximity matching can include coincident nearby food.
A source field from Roles 1/3 would remove that ambiguity. Nearby food art pulls
toward presented heads; real attraction and tighter coil trajectories remain
server work. Plain `ronak note: ` comments mark those handoff points.

Branch audit on December 2: fetched `origin/world-simulation` at `2bc1e76` is
already an ancestor of `main`; `server/sim` matches between those branches.
Tight-circle tail stalling reproduces directly in the authoritative `Snake`
class, before networking or drawing. Its distance-threshold follow rule leaves
trailing points fixed when preceding points remain within segment spacing.

## Final Role 4 audit

Checked against the desktop-client responsibilities in the assignment PDF.

| Responsibility                              | Result                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| Window, loop, following camera              | Implemented and checked in the packaged Windows app            |
| Snakes, pellets, bounds, score, leaderboard | Implemented using authoritative snapshots                      |
| Mouse/keyboard heading and boost            | Implemented at a separate 30 Hz input cadence                  |
| Buffering and interpolation                 | Implemented; stale ticks, angle wrap and respawn resets tested |
| Connect, death and respawn screens          | Implemented; automatic server respawn shown honestly           |
| Client-design report subsection             | This document is ready for report assembly                     |
| Ten-player presentation clip                | `artifacts/gameplay-30s.webm` at repository root               |

The packaged executable passed the ten-player desktop fixture again, including
resize, fullscreen, boost release, reconnect and WebGL recovery. The presentation
clip uses ten real TCP/UDP sessions, with one desktop player and nine scripted
test peers. The recorder captures only the actual game canvas, excluding test
menus and desktop chrome.

Local implementation and deliverables are ready for team integration. Formal
submission still requires merging the work, handing the report subsection and
clip to the team, and placing the clip in the architecture slide. Those actions
have not been performed here. The final shared Role 3 codec and Role 5 live
network-impairment evaluation still require team integration and verification.
