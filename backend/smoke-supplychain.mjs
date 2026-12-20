import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";
import { connectSupplyChain } from "./supply-chain.mjs";
import { deadlineFromLatest } from "../frontend/src/local-auction.mjs";

// Chain-level smoke test of the full Member 4 flow through the same reader the API uses.
// Needs a local Hardhat node with both deployments. It creates fixtures: use a throwaway chain.
const load = async (env, fallback) => JSON.parse(await readFile(process.env[env] ?? new URL(fallback, import.meta.url), "utf8"));
const base = await load("AGROTRUST_DEPLOYMENT", "../frontend/public/local-deployment.json");
const config = await load("AGROTRUST_SUPPLYCHAIN", "../frontend/public/local-supplychain.json");
const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
const reader = await connectSupplyChain(config, rpc);
const [admin, , inspector, farmer, buyer, , , manager, carrier, carrier2, stranger] = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => rpc.getSigner(i)));
const at = (entry, signer) => new Contract(entry.address, entry.abi, signer);
const certs = at(base.contracts.QualityCertificate, admin);
const receipts = at(config.contracts.WarehouseReceipt, admin);
const supply = at(config.contracts.SupplyChain, admin);
const escrow = at(config.contracts.MockEscrowStatus, admin);
const wait = async (tx) => (await tx).wait();
const rejects = (action, name) => assert.rejects(action, (e) => e.revert?.name === name || e.message.includes(name));
const stamp = Date.now();
const lot = id("smoke-supply-lot-" + stamp), order = id("smoke-supply-order-" + stamp);

await wait(certs.setInspector(await inspector.getAddress(), true));
await wait(receipts.setManager(await manager.getAddress(), true));
for (const c of [carrier, carrier2]) await wait(supply.setCarrier(await c.getAddress(), true));
assert.equal(await reader.isManager(await manager.getAddress()), true);
assert.equal(await reader.isManager(await stranger.getAddress()), false);
assert.equal(await reader.isCarrier(await carrier.getAddress()), true);

const now = (await rpc.getBlock("latest")).timestamp;
const issued = await wait(certs.connect(inspector).issue(lot, id("report"), deadlineFromLatest(now, 3600)));
const certId = certs.interface.parseLog(issued.logs[0]).args.id;
await rejects(receipts.connect(stranger).mint.staticCall(await farmer.getAddress(), lot, certId, 2400, id("wh")), "Unauthorized");
const minted = await wait(receipts.connect(manager).mint(await farmer.getAddress(), lot, certId, 2400, id("wh")));
const receipt = await reader.receiptFromTransaction(minted.hash);
assert.equal(receipt.status, "ACTIVE");
assert.equal(receipt.quantityKg, 2400);
assert.equal(receipt.lotRef, lot);
assert.equal(await reader.receiptOfLot(lot), receipt.id);
await rejects(receipts.connect(manager).mint.staticCall(await buyer.getAddress(), lot, certId, 1, id("wh")), "LotAlreadyReceipted");

await wait(receipts.connect(farmer).reserve(receipt.id, order));
await rejects(supply.connect(manager).createShipment.staticCall(order, receipt.id, await carrier.getAddress(), await buyer.getAddress()), "OrderNotFunded");
await wait(escrow.setFunded(order, true));
const created = await wait(supply.connect(manager).createShipment(order, receipt.id, await carrier.getAddress(), await buyer.getAddress()));
const createdEvents = await reader.shipmentEventsFromTransaction(created.hash);
assert.deepEqual(createdEvents.map((e) => e.kind), ["SHIPMENT_CREATED", "CHECKPOINT"]);
const shipmentId = createdEvents[0].chainId;
assert.equal((await reader.shipment(shipmentId)).status, "ASSIGNED");

await rejects(supply.connect(carrier2).collect.staticCall(shipmentId, id("e")), "Unauthorized");
const collected = await wait(supply.connect(carrier).collect(shipmentId, id("e")));
assert.equal((await reader.receipt(receipt.id)).status, "REDEEMED", "collection redeems the receipt");
assert.ok((await reader.shipmentEventsFromTransaction(collected.hash)).some((e) => e.kind === "CUSTODY_TRANSFERRED"));
await wait(supply.connect(carrier).recordCheckpoint(shipmentId, id("multan")));
await wait(supply.connect(carrier).proposeCustody(shipmentId, await carrier2.getAddress(), id("handover")));
await rejects(supply.connect(stranger).acceptCustody.staticCall(shipmentId, id("x")), "Unauthorized");
await wait(supply.connect(carrier2).acceptCustody(shipmentId, id("handover")));
assert.equal((await reader.shipment(shipmentId)).custodian, (await carrier2.getAddress()).toLowerCase());
const proof = id("proof-of-delivery");
await wait(supply.connect(carrier2).submitDelivery(shipmentId, proof));
assert.equal((await reader.shipment(shipmentId)).proofHash, proof);
await rejects(supply.connect(carrier2).acceptDelivery.staticCall(shipmentId), "Unauthorized");
await wait(supply.connect(buyer).acceptDelivery(shipmentId));
assert.equal((await reader.shipment(shipmentId)).status, "ACCEPTED");
assert.equal(await supply.isDeliveryAccepted(order), true);
await rejects(supply.connect(buyer).disputeDelivery.staticCall(shipmentId, id("late")), "InvalidTransition");
assert.equal(await reader.receiptFromTransaction(created.hash), null, "a non-mint transaction is not a receipt");
console.log("Receipt, funded shipment, custody hand-over, proof hash and buyer acceptance verified through the API's chain reader.");
