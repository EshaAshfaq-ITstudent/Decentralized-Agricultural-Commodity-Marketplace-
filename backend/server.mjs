import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { WebSocketServer } from "ws";
import { createApp } from "./app.mjs";
import { connectChain } from "./chain.mjs";
import { connectSupplyChain } from "./supply-chain.mjs";
import { connectMarketplace } from "./marketplace-chain.mjs";

const configFile = process.env.AGROTRUST_DEPLOYMENT
  ?? new URL("../frontend/public/local-deployment.json", import.meta.url);
const config = JSON.parse(await readFile(configFile, "utf8"));
const db = new PrismaClient();
await db.$connect();
const chain = await connectChain(config);
// Member 4 contracts are optional: the original trading and quality API keeps working without them.
const supplyFile = process.env.AGROTRUST_SUPPLYCHAIN ?? new URL("../frontend/public/local-supplychain.json", import.meta.url);
let supply;
try { supply = await connectSupplyChain(JSON.parse(await readFile(supplyFile, "utf8"))); }
catch (error) { console.warn("Supply chain routes disabled:", error.code === "ENOENT" ? "no local-supplychain.json (run deploy-supplychain.mjs)" : error.message); }
// Member 1 contracts are optional too: the existing trading, quality and supply APIs keep working without them.
const marketplaceFile = process.env.AGROTRUST_MARKETPLACE ?? new URL("../frontend/public/local-marketplace.json", import.meta.url);
let marketplace;
try { marketplace = await connectMarketplace(JSON.parse(await readFile(marketplaceFile, "utf8"))); }
catch (error) { console.warn("Marketplace routes disabled:", error.code === "ENOENT" ? "no local-marketplace.json (run deploy-marketplace.mjs)" : error.message); }
const server = createServer(createApp({ db, chain, supply, marketplace, modelUrl: process.env.AGROTRUST_MODEL_URL,
  riskUrl: process.env.AGROTRUST_RISK_URL, deliveryUrl: process.env.AGROTRUST_DELIVERY_URL, priceUrl: process.env.AGROTRUST_PRICE_URL }));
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
