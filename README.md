# Slither Game (Team 17)

A Slither.io-style multiplayer game. Clients send inputs; an authoritative server simulates the world and sends snapshots back.

## Compile and Usage

Requires Node.js (v22 or later has been tested). No packages to install and
no compile step.

```bash
npm start    # server on TCP 4000, UDP 4001
npm test     # simulation and networking tests
```

To change ports (macOS or Linux):

```bash
TCP_PORT=5000 UDP_PORT=5001 npm start
```

Stop the server with Ctrl+C. For other machines to connect, allow both ports
through the firewall.

The desktop client and bots are not yet in the repository.

## Network protocol

TODO: Not finalized until the protocol spec is frozen. TCP messages are one JSON
object per line; each UDP datagram is one JSON object.

1. Send `{"type":"join"}` over TCP.
2. Receive `welcome` (`playerId`, `token`, `udpPort`, world size, rates) or
   `join_error`.
3. Send inputs over UDP to `udpPort`:
   `{"type":"input","token":"…","heading":1.57,"boost":false,"seq":1}`.
   `seq` must increase.
4. Receive `snapshot` over UDP (`tick`, `ack`, `alive`, `snakes`, `pellets`,
   `leaderboard`, `deaths`). Discard older ticks.
5. Send `{"type":"ping","time":T}` over TCP about once a second.
6. Send `{"type":"leave"}` to quit.

A `death` message arrives over TCP when you die; respawn is automatic.
Clients silent for 5 seconds are disconnected.

## Layout

| Folder | Contents |
|---|---|
| `server/sim` | World simulation (see its README) |
| `server/net` | Sockets, sessions, snapshot sending |
