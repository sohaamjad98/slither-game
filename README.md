# Team 17: Slither.io

A Slither.io-style multiplayer game. Clients send inputs; an authoritative server simulates the world and sends snapshots back.

## Compile and Usage

Requires Node.js 22 or later. The desktop client uses Electron; no frontend
framework, bundler, or compile step is required. The first `npm run client`
downloads the Electron runtime (about 260 MB), so it needs internet access once.

```bash
npm install
npm start             # server on TCP 4000, UDP 4001
# In another terminal:
npm run client        # native desktop game
npm test              # protocol, simulation, networking, and client tests
npm run test:desktop  # automated ten-player desktop test and recording
npm run package       # Windows application in dist/Slither-win32-x64
```

To change ports:

```bash
TCP_PORT=5000 UDP_PORT=5001 npm start               # macOS / Linux
$env:TCP_PORT=5000; $env:UDP_PORT=5001; npm start   # Windows PowerShell
```

Stop the server with Ctrl+C. For other machines to connect, allow both ports
through the firewall.

In the client, open **Server connection** to enter another machine's IPv4
address or hostname, optionally followed by `:TCP_PORT`. UDP uses the port
negotiated by the server. The server remains a separate process when packaged.

Steer with the mouse, hold left click or Space to boost. A/D or left/right
arrows also steer. Escape opens the game menu; F11 toggles fullscreen.
CRT is always on. Server, nickname, skin, and sensible window dimensions are
remembered. Your nickname is sent to the server and shown to other players;
your skin is shown only to you, and others see you in a colour derived from
your player id.

Original editable PNGs are in [client/assets](client/assets). Regenerate with
`npm run assets`. [Client design and compatibility](client/DESIGN.md) describes
the implementation and server limitations.

The desktop test opens the real application and connects nine scripted socket
peers to an isolated server. Screenshots, measured diagnostics, and
`desktop-demo.webm` are written to `artifacts/` (ignored by Git).
These peers are test fixtures, not the Role 5 bot implementation.

The presentation-ready recording is `artifacts/gameplay-30s.webm`: 30 seconds of
gameplay with ten connected players. `desktop-demo.webm` is the separate automated
test recording, which includes menus and connection checks.

## Testing and evaluation

The tools in `tools/` are used only for testing; normal play does not need
them. Results and figures are in [docs/report](docs/report) (§4 of the report).

```bash
npm run test:eval     # bot, relay and ten-player system tests (about 20 s)
npm run bots -- --count 9               # nine headless players on 127.0.0.1:4000
npm run relay -- --latency 50 --jitter 10 --loss 0.05
                      # bad network on port 5000, forwarding to 127.0.0.1:4000
npm run bots -- --port 5000 --count 10  # bots through the relay
npm run scenario -- --players 10 --loss 0.1 --duration 20   # one measured run
npm run experiments   # all sweeps (about 7 min), then redraw the figures
npm run figures:png   # PNG copies of the figures, for slides or PDF export
```

To play over the bad network yourself, start the relay, then enter
`127.0.0.1:5000` in **Server connection**. The relay tells the client
to use its UDP port, so nothing else needs to change. `--latency` and
`--jitter` are one-way, in ms. `--loss` is a probability from 0 to 1 and
applies in each direction.

## Network protocol

The full specification is [common/protocol/PROTOCOL.md](common/protocol/PROTOCOL.md),
implemented once in `common/protocol` and shared by server, client and bots.
Messages are binary: TCP messages are length-prefixed, each UDP datagram is one
message, and every message starts with a version byte and a type byte.

1. Over TCP send `JOIN`; receive `WELCOME` (player ID, UDP token, UDP port,
   rates, world size) or `JOIN_ERROR`.
2. Over UDP send `INPUT` (token, sequence number, heading, boost) at 30 Hz.
3. Over UDP receive `SNAPSHOT` at 20 Hz (nearby snakes and pellets,
   leaderboard, deaths, last input applied). Older sequence numbers are dropped.
4. Over TCP send `PING` once a second (answered by `PONG`), receive `DEATH`,
   and send `LEAVE` to quit. Clients silent for 5 seconds are disconnected.

## Layout

| Folder            | Contents                                             |
| ----------------- | ---------------------------------------------------- |
| `common/protocol` | Protocol spec, encoder/decoder, framing, sequencing  |
| `server/sim`      | World simulation (see its README)                    |
| `server/network`  | Sockets, sessions, snapshot sending                  |
| `client/electron` | Native window, restricted bridge, TCP/UDP connection |
| `client/src`      | Input, timeline, sprite drawing, CRT display         |
| `client/assets`   | Original PNG sprites and bitmap font                 |
| `tools/bots`      | Headless bot clients for testing                     |
| `tools/netem`     | Latency, jitter and loss relay for testing           |
| `tools/eval`      | System tests, metrics, experiments and figures       |
