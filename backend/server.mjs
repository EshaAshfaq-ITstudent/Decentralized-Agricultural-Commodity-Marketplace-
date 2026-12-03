import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { WebSocketServer } from "ws";
import { createApp } from "./app.mjs";
import { connectChain } from "./chain.mjs";

const configFile = process.env.AGROTRUST_DEPLOYMENT
  ?? new URL("../frontend/public/local-deployment.json", import.meta.url);
const config = JSON.parse(await readFile(configFile, "utf8"));
const db = new PrismaClient();
await db.$connect();
const chain = await connectChain(config);
const server = createServer(createApp({ db, chain }));
const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 });
server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/bids" || request.headers.origin !== (process.env.AGROTRUST_UI_ORIGIN ?? "http://127.0.0.1:5173")
      || ws.clients.size >= 100) return socket.destroy();
  ws.handleUpgrade(request, socket, head, (client) => ws.emit("connection", client, request));
});
const stopWatching = await chain.watchBids((bid) => {
  for (const client of ws.clients) {
    if (client.readyState !== 1) continue;
    if (client.bufferedAmount > 64 * 1024) client.terminate();
    else client.send(JSON.stringify({ event: "BidAccepted", ...bid }));
  }
});
server.once("close", stopWatching);
server.listen(3001, "127.0.0.1", () => console.log("Member 2 API online at http://127.0.0.1:3001"));
