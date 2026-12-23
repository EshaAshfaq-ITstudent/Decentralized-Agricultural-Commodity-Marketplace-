import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";
import { connectMarketplace, LOT_STATUS } from "./marketplace-chain.mjs";

// Chain-level smoke test of the Member 1 flow through the same reader the API uses.
// Needs a local Hardhat node with the registered, marketplace and quality deployments.
const config = JSON.parse(await readFile(process.env.AGROTRUST_MARKETPLACE ?? new URL("../frontend/public/local-marketplace.json", import.meta.url), "utf8"));
const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
const reader = await connectMarketplace(config, rpc);
const [admin, , inspector, farmer, buyer, stranger] = await Promise.all([0, 1, 2, 3, 4, 10].map((index) => rpc.getSigner(index)));
const registry = new Contract(config.contracts.ParticipantRegistry.address, config.contracts.ParticipantRegistry.abi, admin);
const marketplace = new Contract(config.contracts.Marketplace.address, config.contracts.Marketplace.abi, admin);
const wait = async (tx) => (await tx).wait();
const rejects = (action, name) => assert.rejects(action, (error) =>
  error.revert?.name === name || error.message.includes(name) || String(error.info?.error?.message ?? "").includes(name));
const stamp = Date.now();
const batchId = id("smoke-member1-lot-" + stamp);
const certificateHash = id("smoke-member1-cert-" + stamp);

// Participant verification emits the events the API audits.
const farmerRole = await registry.FARMER_ROLE(), inspectorRole = await registry.INSPECTOR_ROLE(),
  buyerRole = await registry.BUYER_ROLE(), reserverRole = await marketplace.RESERVER_ROLE();
const farmerAddress = (await farmer.getAddress()).toLowerCase();
const buyerAddress = (await buyer.getAddress()).toLowerCase();
const roleTx = await wait(registry.verifyParticipant(await farmer.address, farmerRole));
const roleEvents = await reader.participantEventsFromTransaction(roleTx.hash);
assert.ok(roleEvents.some((event) => event.kind === "PARTICIPANT_VERIFIED" && event.role === "FARMER" && event.account === farmerAddress));
await wait(registry.verifyParticipant(await inspector.getAddress(), inspectorRole));
await wait(registry.verifyParticipant(await buyer.getAddress(), buyerRole));
assert.deepEqual((await reader.rolesOf(await farmer.getAddress())).sort(), ["FARMER"]);
assert.equal(await reader.isVerified(await stranger.getAddress(), "FARMER"), false);

// Farmer registers a whole lot; guards reject wrong roles, duplicates and invalid input.
await rejects(marketplace.connect(stranger).registerLot(batchId, id("WHEAT"), 1000, 1), "NotRole");
await rejects(marketplace.connect(farmer).registerLot(batchId, id("WHEAT"), 0, 1), "InvalidInput");
await rejects(marketplace.connect(farmer).registerLot(batchId, id("WHEAT"), 1000, 6), "InvalidInput");
const registered = await wait(marketplace.connect(farmer).registerLot(batchId, id("WHEAT"), 1000, 1));
const registeredEvents = await reader.lotEventsFromTransaction(registered.hash);
assert.deepEqual(registeredEvents.map((event) => event.kind), ["LOT_REGISTERED"]);
assert.equal(registeredEvents[0].cropCode, id("WHEAT").toLowerCase());
assert.equal(registeredEvents[0].quantityKg, 1000);
await rejects(marketplace.connect(farmer).registerLot(batchId, id("WHEAT"), 1000, 1), "DuplicateBatch");
let lot = await reader.lot(batchId);
assert.equal(lot.status, "REGISTERED");
assert.equal(lot.seller, (await farmer.getAddress()).toLowerCase());
assert.equal(lot.verified, false);

// Inspector verifies, then the farmer lists.
await rejects(marketplace.connect(stranger).verifyLot(batchId, certificateHash), "NotRole");
await rejects(marketplace.connect(farmer).verifyLot(batchId, certificateHash), "NotRole");
await rejects(marketplace.connect(inspector).verifyLot(batchId, "0x" + "0".repeat(64)), "InvalidInput");
const verified = await wait(marketplace.connect(inspector).verifyLot(batchId, certificateHash));
const verifiedEvents = await reader.lotEventsFromTransaction(verified.hash);
assert.equal(verifiedEvents[0].kind, "LOT_VERIFIED");
assert.equal(verifiedEvents[0].certificateHash, certificateHash);
lot = await reader.lot(batchId);
assert.equal(lot.verified, true);
assert.equal(lot.certificateHash, certificateHash);

await rejects(marketplace.connect(farmer).listLot(batchId, 0), "InvalidInput");
const listed = await wait(marketplace.connect(farmer).listLot(batchId, 250));
assert.equal((await reader.lotEventsFromTransaction(listed.hash))[0].pricePerKg, 250);
lot = await reader.lot(batchId);
assert.equal(lot.status, LOT_STATUS[2]);
assert.equal(lot.pricePerKg, 250);

// Buyer reserves the fixed price atomically; a second reservation cannot overwrite it.
await rejects(marketplace.connect(stranger).reserveFixedPrice(batchId), "NotRole");
const reserved = await wait(marketplace.connect(buyer).reserveFixedPrice(batchId));
const reservedEvents = await reader.lotEventsFromTransaction(reserved.hash);
assert.equal(reservedEvents[0].kind, "LOT_RESERVED");
assert.equal(reservedEvents[0].buyer, (await buyer.getAddress()).toLowerCase());
lot = await reader.lot(batchId);
assert.equal(lot.status, "RESERVED");
assert.equal(lot.reservedFor, (await buyer.getAddress()).toLowerCase());
await rejects(marketplace.connect(buyer).reserveFixedPrice(batchId), "WrongStatus");

// Reservations expire after the funding window and can be released by anyone.
await rejects(marketplace.connect(stranger).releaseExpired(batchId), "ReservationNotExpired");
await rpc.send("evm_increaseTime", [Number(config.fundingWindow) + 1]);
await rpc.send("evm_mine", []);
// Explicit gas limit: Hardhat's gas estimator can simulate against the pre-jump pending block.
const released = await wait(marketplace.connect(stranger).releaseExpired(batchId, { gasLimit: 300_000 }));
assert.equal((await reader.lotEventsFromTransaction(released.hash))[0].kind, "RESERVATION_RELEASED");
assert.equal((await reader.lot(batchId)).status, "LISTED");

// Seller delists and relists; auction/escrow contracts (RESERVER_ROLE) can reserve for, release and mark sold.
await wait(marketplace.connect(farmer).delistLot(batchId));
assert.equal((await reader.lot(batchId)).status, "REGISTERED");
await wait(marketplace.connect(farmer).listLot(batchId, 260));
await wait(marketplace.grantRole(reserverRole, await admin.getAddress()));
await wait(marketplace.reserveFor(batchId, await buyer.getAddress()));
assert.equal((await reader.lot(batchId)).status, "RESERVED");
await wait(marketplace.releaseReservation(batchId));
assert.equal((await reader.lot(batchId)).status, "LISTED");
await wait(marketplace.reserveFor(batchId, await buyer.getAddress()));
const sold = await wait(marketplace.markSold(batchId));
const soldEvents = await reader.lotEventsFromTransaction(sold.hash);
assert.equal(soldEvents[0].kind, "LOT_SOLD");
assert.equal(soldEvents[0].buyer, (await buyer.getAddress()).toLowerCase());
lot = await reader.lot(batchId);
assert.equal(lot.status, "SOLD");
assert.equal(await reader.lot(id("does-not-exist")), null);
assert.deepEqual(await reader.lotEventsFromTransaction(id("not-a-tx")), []);

console.log("Registry roles, verified lot, listing, atomic reservation, expiry, reserver hooks and sale verified through the API's chain reader.");
