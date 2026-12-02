// reads ports from the environment and runs the server.
import { GameServer } from "./server.js";

const server = new GameServer({
    tcpPort: Number(process.env.TCP_PORT ?? 4000),
    udpPort: Number(process.env.UDP_PORT ?? 4001),
});

try {
    await server.start();
} catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    console.log(
        `Server is already running, or another application is using port ${error.port}.`
    );
    console.log("Run npm run client to connect to the existing game server.");
    process.exit(0);
}
console.log(`Server listening: TCP ${server.tcpPort}, UDP ${server.udpPort}`);

process.on("SIGINT", async () => {
    await server.stop();
    process.exit(0);
});
