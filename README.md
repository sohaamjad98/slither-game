# Team 17: Slither.io

A Slither.io-style multiplayer game. Clients send inputs; an authoritative server simulates the world and sends snapshots back.

## Compile and Usage

Requires Node.js 22 or later. The desktop client uses Electron; no frontend
framework, bundler, or compile step is required.

```bash
npm install
npm start             # server on TCP 4000, UDP 4001
# In another terminal:
npm run client        # native desktop game
npm test              # protocol, simulation, networking, and client tests
npm run test:desktop  # automated ten-player desktop test and recording
npm run package       # Windows application in dist/Slither-win32-x64
```

To change ports (macOS or Linux):

```bash
TCP_PORT=5000 UDP_PORT=5001 npm start
```

Stop the server with Ctrl+C. For other machines to connect, allow both ports
through the firewall.

In the client, open **Server connection** to enter another machine's IPv4
address or hostname, optionally followed by `:TCP_PORT`. UDP uses the port
negotiated by the server. The server remains a separate process when packaged.

Steer with the mouse, hold left click or Space to boost. A/D or left/right
arrows also steer. Escape opens the game menu; F11 toggles fullscreen.
CRT is always on. Server, nickname, skin, and sensible window dimensions are
remembered. Nickname and skin are currently local only.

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
