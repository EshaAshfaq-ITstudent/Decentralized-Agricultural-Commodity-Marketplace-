import { deadlineFromLatest, localChainTime, parseTotalEth } from "../frontend/src/local-auction.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { on, once } from "node:events";
import { Contract, JsonRpcProvider, id } from "ethers";
import WebSocket from "ws";

const base = "http://127.0.0.1:3001";
const deployment = JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT ?? new URL("../frontend/public/local-deployment.json", import.meta.url), "utf8"));
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
const admin = await provider.getSigner(0);
const buyer = await provider.getSigner(1);
const inspector = await provider.getSigner(2);
const outsider = await provider.getSigner(3);
const { address, abi } = deployment.contracts.QualityCertificate;
const registry = new Contract(address, abi, admin);

async function post(path, body, token, expected = 200) {
  const response = await fetch(base + path, { method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}

async function session(signer) {
  const wallet = await signer.getAddress();
  const challenge = await post("/auth/challenge", { wallet });
  const signature = await signer.signMessage(challenge.message);
  return (await post("/auth/session", { wallet, signature })).token;
}

await (await registry.setInspector(await inspector.getAddress(), true)).wait();
const buyerToken = await session(buyer);
const inspectorToken = await session(inspector);
const outsiderToken = await session(outsider);
const lotRef = id("inspection-smoke-" + Date.now());
const reportHash = id("report");
const item = await post("/inspections", { lotRef }, buyerToken, 201);
await post("/inspections/" + item.id + "/approve", { reportHash }, buyerToken, 403);
await post("/inspections/" + item.id + "/approve", { reportHash }, inspectorToken);
const now = localChainTime((await provider.getBlock("latest")).timestamp);
const issued = await (await registry.connect(inspector).issue(lotRef, reportHash, now + 3600)).wait();
const saved = await post("/inspections/" + item.id + "/certificate", { transactionHash: issued.hash }, inspectorToken);
assert.equal(saved.status, "CERTIFIED");
const checked = await fetch(base + "/certificates/" + saved.certificateId).then((response) => response.json());
assert.equal(checked.valid, true);
assert.equal(checked.reportHash, reportHash);

const thread = await post("/negotiations", { counterparty: await inspector.getAddress(), auctionRef: id("auction") }, buyerToken, 201);
await post("/negotiations/" + thread.id + "/messages", { text: "Can we deliver Friday?" }, inspectorToken, 201);
await post("/negotiations/" + thread.id + "/messages", { text: "Hidden thread" }, outsiderToken, 404);
const history = await fetch(base + "/negotiations/" + thread.id + "/messages", { headers: { Authorization: "Bearer " + buyerToken } }).then((response) => response.json());
assert.equal(history[0].text, "Can we deliver Friday?");

const sample = process.argv[2];
if (sample) {
  const prediction = await fetch(base + "/predict", {
    method: "POST", body: await readFile(sample),
    headers: { Authorization: "Bearer " + buyerToken, "Content-Type": "image/jpeg" },
  });
  assert.equal(prediction.status, 200);
  assert.equal((await prediction.json()).advisory, true);
  console.log("Authenticated prediction on a real WheatVision sample verified.");
}

const forward = deployment.contracts.ForwardAuction;
const market = new Contract(forward.address, forward.abi, admin);
const created = await (await market.create(lotRef, deadlineFromLatest(now, 3600), parseTotalEth("0.4"))).wait();
const auctionId = market.interface.parseLog(created.logs[0]).args.id;
const ws = new WebSocket("ws://127.0.0.1:3001/bids", { origin: process.env.AGROTRUST_UI_ORIGIN ?? "http://127.0.0.1:5173" });
try {
  await once(ws, "open");
  const stream = on(ws, "message", { signal: AbortSignal.timeout(20000) });
  try {
    const bid = await (await market.connect(buyer).bid(auctionId, parseTotalEth("0.45"))).wait();
    for await (const [message] of stream) {
      const event = JSON.parse(message.toString());
      if (event.transactionHash !== bid.hash) continue;
      assert.equal(event.id, String(auctionId));
      assert.equal(event.price, String(parseTotalEth("0.45")));
      break;
    }
  } finally { await stream.return(); }
} finally { ws.close(); }
console.log("PostgreSQL inspection and negotiation, confirmed certificate, and WebSocket bidding verified.");
