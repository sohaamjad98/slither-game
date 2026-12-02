// reads ports from the environment and runs the server.
import { GameServer } from "./server.js";

const server = new GameServer({
    tcpPort: Number(process.env.TCP_PORT ?? 4000),
    udpPort: Number(process.env.UDP_PORT ?? 4001)
});

await server.start();
console.log(`Server listening: TCP ${server.tcpPort}, UDP ${server.udpPort}`);

process.on("SIGINT", async () => {
    await server.stop();
    process.exit(0);
});
