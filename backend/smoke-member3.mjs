// End-to-end check of the Member 3 slice against RUNNING local services.
// Needs: Hardhat node (8545), deployment file, backend API (3001) with PostgreSQL, risk service (8003).
// Usage (from backend/): node smoke-member3.mjs
// It creates fixtures (auctions, escrow orders, evidence, risk rows). Use only a local development database and chain.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Contract, JsonRpcProvider, id, keccak256, parseEther } from "ethers";

const api = process.env.AGROTRUST_API ?? "http://127.0.0.1:3001";
const configFile = process.env.AGROTRUST_DEPLOYMENT ?? new URL("../frontend/public/local-deployment.json", import.meta.url);
const config = JSON.parse(readFileSync(configFile, "utf8"));
const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
assert.equal((await rpc.getNetwork()).chainId, 31337n, "Expected local Hardhat chain 31337");
const [admin, seller, buyer, arbitrator, reporter] = await Promise.all([0, 1, 2, 3, 4].map((index) => rpc.getSigner(index)));
const address = (signer) => signer.getAddress();
const at = (name, signer) => new Contract(config.contracts[name].address, config.contracts[name].abi, signer);
const step = (text) => console.log("PASS " + text);
const stamp = Date.now();

async function session(signer) {
  const wallet = (await address(signer)).toLowerCase();
  const post = (path, body, token) => fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body) });
  const { message } = await (await post("/auth/challenge", { wallet })).json();
  const { token } = await (await post("/auth/session", { wallet, signature: await signer.signMessage(message) })).json();
  assert.ok(token, "sign-in failed for " + wallet);
  return token;
}
const call = (token, path, init = {}) => fetch(api + path, { ...init, headers: { Authorization: "Bearer " + token, ...(init.headers ?? {}) } });
const send = async (promise) => (await promise).wait();

// eth_getBalance sent directly: the provider caches getBalance for a moment and would return a stale value.
const balanceOf = async (signer) => BigInt(await rpc.send("eth_getBalance", [await address(signer), "latest"]));
async function advance(seconds) { await rpc.send("evm_increaseTime", [seconds]); await rpc.send("evm_mine", []); }
async function chainTime() { return (await rpc.getBlock("latest")).timestamp; }

assert.equal((await fetch(api + "/health")).status, 200, "Backend is not running");
assert.ok(config.contracts.Escrow && config.contracts.DisputeResolution, "Deployment has no Escrow. Run deploy-local.mjs again.");
await send(at("DisputeResolution", admin).setArbitrator(await address(arbitrator), true));
await send(at("Escrow", admin).setDeliveryReporter(await address(reporter), true));
step("administrator authorized an arbitrator and a delivery reporter");

// 1. Forward auction -> escrow -> delivery -> acceptance -> withdrawal
const forward = at("ForwardAuction", seller);
const closesAt = (await chainTime()) + 1800;
const idOfAuction = Number(await forward.create.staticCall(id("smoke-lot-" + stamp), closesAt, parseEther("0.5")));
await send(forward.create(id("smoke-lot-" + stamp), closesAt, parseEther("0.5")));
await send(at("ForwardAuction", buyer).bid(idOfAuction, parseEther("0.8")));
await advance(1900);
await send(forward.finalize(idOfAuction));
await send(at("Escrow", buyer).createFromAuction(config.contracts.ForwardAuction.address, idOfAuction));
const orderId = String(Number(await at("Escrow", buyer).orderCount()));
step("auction #" + idOfAuction + " finalized and escrow order " + orderId + " created from it");

const tokens = { buyer: await session(buyer), seller: await session(seller), arbitrator: await session(arbitrator) };
const buyerFund = await send(at("Escrow", buyer).fund(orderId, { value: parseEther("0.8") }));
let response = await call(tokens.buyer, "/payments/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transactionHash: buyerFund.hash }) });
assert.equal(response.status, 201, "payment events: " + response.status);
assert.equal((await response.json())[0].name, "EscrowFunded");
step("funding recorded in the backend payment history");

assert.equal((await call(tokens.buyer, "/escrow/orders/" + orderId).then((r) => r.json())).status, "Funded");
await send(at("Escrow", reporter).reportDelivery(orderId));
await send(at("Escrow", buyer).acceptDelivery(orderId));
const sellerBefore = await balanceOf(seller);
await send(at("Escrow", seller).withdraw());
assert.ok((await balanceOf(seller)) > sellerBefore + parseEther("0.79"), "seller balance did not increase by the payment");
step("delivery accepted and the seller withdrew the payment");

response = await call(tokens.seller, "/invoices/" + orderId);
assert.equal(response.status, 200);
const invoice = await response.json();
assert.equal(invoice.priceEth, "0.8");
assert.equal(invoice.status, "Released");
step("invoice " + invoice.number + " matches the confirmed order");
assert.equal((await call(tokens.arbitrator, "/risk/assess", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId }) })).status, 201);
assert.equal((await call(tokens.buyer, "/risk/assess", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId }) })).status, 403);
step("risk assessment works for a reviewer and is refused for a trader");

// 2. Fixed-price order -> dispute with evidence -> arbitrator split
await send(at("Escrow", admin).createDirect(await address(buyer), await address(seller), id("smoke-direct-" + stamp), parseEther("1")));
const disputeOrder = String(Number(await at("Escrow", admin).orderCount()));
await send(at("Escrow", buyer).fund(disputeOrder, { value: parseEther("1") }));
const png = Buffer.from("89504e470d0a1a0a" + "00".repeat(32) + stamp.toString(16), "hex");
response = await call(tokens.buyer, "/disputes/" + disputeOrder + "/evidence", { method: "POST", headers: { "Content-Type": "image/png" }, body: png });
assert.equal(response.status, 201, "evidence upload: " + response.status);
const { hash, id: evidenceId } = await response.json();
assert.equal(hash, keccak256(new Uint8Array(png)));
await send(at("DisputeResolution", buyer).openDispute(disputeOrder, hash));
const file = await call(tokens.arbitrator, "/disputes/evidence/" + evidenceId + "/file");
assert.equal(file.status, 200);
assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
step("evidence stored off-chain, hash opened the on-chain dispute, arbitrator can read the file");

const ruling = await send(at("DisputeResolution", arbitrator).resolve(disputeOrder, parseEther("0.25"), id("ruling-" + stamp)));
assert.equal(String(await at("Escrow", buyer).pending(await address(buyer))), String(parseEther("0.25")));
assert.equal(String(await at("Escrow", buyer).pending(await address(seller))), String(parseEther("0.75")));
response = await call(tokens.seller, "/payments/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transactionHash: ruling.hash }) });
assert.equal(response.status, 201);
await send(at("Escrow", buyer).withdraw());
await send(at("Escrow", seller).withdraw());
assert.equal((await call(tokens.buyer, "/escrow/orders/" + disputeOrder).then((r) => r.json())).status, "Resolved");
step("arbitrator split 0.25 / 0.75 ETH, both parties withdrew, order is Resolved");

response = await call(tokens.arbitrator, "/risk/assessments?review=PENDING");
const [pending] = await response.json();
assert.ok(pending, "no pending assessment");
response = await call(tokens.arbitrator, "/risk/assessments/" + pending.id + "/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: "CLEARED", note: "smoke test review" }) });
assert.equal(response.status, 200);
const audit = await call(tokens.arbitrator, "/audit").then((r) => r.json());
assert.ok(audit.some((entry) => entry.action === "risk.reviewed") && audit.some((entry) => entry.action === "evidence.uploaded"));
step("reviewer decision saved and the audit log shows the actions");
console.log("\nALL MEMBER 3 CHECKS PASSED");
