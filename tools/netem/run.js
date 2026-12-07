// Command-line impairment relay (Role 5). See relay.js for the model.
//
// Start the server, then the relay in front of it, then point clients or bots
// at the relay's TCP port instead of the server's:
//
//   npm start                                              # server on 4000/4001
//   node tools/netem/run.js --latency 50 --jitter 10 --loss 0.05
//   npm run client     # connect to 127.0.0.1:5000 in "Server connection"
//   npm run bots -- --port 5000 --count 9
//
// Options:
//   --server H:P    server address and TCP port (default 127.0.0.1:4000)
//   --listen P      relay TCP port (default 5000); the relay's UDP port is
//                   the same number, and clients learn it from WELCOME
//   --host H        address to listen on (default 127.0.0.1; 0.0.0.0 for LAN)
//   --latency MS    one-way delay added in each direction (default 0)
//   --jitter MS     +/- random variation on the delay (default 0)
//   --loss P        probability 0..1 that a UDP datagram is dropped, and that
//                   a TCP chunk waits one extra retransmission timeout (default 0)
//   --rto MS        that retransmission timeout (default 200)
//   --seed N        random seed (default 1)

import { pathToFileURL } from "node:url";
import { ImpairmentRelay } from "./relay.js";

export function parseArgs(argv) {
    const args = { server: "127.0.0.1:4000", listen: 5000, host: "127.0.0.1", latency: 0, jitter: 0, loss: 0, rto: 200, seed: 1 };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i].replace(/^--/, "");
        const value = argv[++i];
        if (!(key in args) || value === undefined) throw new Error(`unknown or incomplete option --${key}`);
        args[key] = ["server", "host"].includes(key) ? value : Number(value);
    }
    const [serverHost, port = "4000"] = args.server.split(":");
    return { ...args, serverHost, serverTcpPort: Number(port) };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const relay = new ImpairmentRelay({
        host: args.host,
        tcpPort: args.listen,
        udpPort: args.listen,
        serverHost: args.serverHost,
        serverTcpPort: args.serverTcpPort,
        latency: args.latency,
        jitter: args.jitter,
        loss: args.loss,
        tcpRto: args.rto,
        seed: args.seed
    });
    await relay.start();
    console.log(
        `Relay ${args.host}:${relay.tcpPort} (TCP+UDP) -> ${args.serverHost}:${args.serverTcpPort}  ` +
        `latency ${args.latency} ms, jitter ±${args.jitter} ms, loss ${(args.loss * 100).toFixed(1)}% (each way)`
    );
    const report = setInterval(() => {
        const s = relay.stats;
        console.log(
            `UDP up ${s.udpUp} (dropped ${s.udpUpDropped})  down ${s.udpDown} (dropped ${s.udpDownDropped})  ` +
            `TCP up ${s.tcpUpBytes} B  down ${s.tcpDownBytes} B`
        );
    }, 5000);
    process.on("SIGINT", async () => {
        clearInterval(report);
        await relay.stop();
        process.exit(0);
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
