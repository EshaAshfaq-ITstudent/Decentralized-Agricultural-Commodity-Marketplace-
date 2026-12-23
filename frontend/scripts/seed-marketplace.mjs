import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";

// Idempotent demo data for Member 1's direct marketplace. Local Hardhat chain only.
// Uses the same Hardhat accounts and lot references as the other demo seeds:
// #0 admin, #2 inspector, #3 farmer, #4 buyer.
const read = async (env, fallback) => JSON.parse(await readFile(process.env[env] ?? new URL(fallback, import.meta.url), "utf8"));
const config = await read("AGROTRUST_MARKETPLACE", "../public/local-marketplace.json");
const api = process.env.AGROTRUST_API ?? "http://127.0.0.1:3001";
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if (config.chainId !== 31337 || (await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const [admin, , inspector, farmer, buyer] = await Promise.all([0, 1, 2, 3, 4].map((index) => provider.getSigner(index)));
const adminAddress = await admin.getAddress(), inspectorAddress = await inspector.getAddress(),
  farmerAddress = await farmer.getAddress(), buyerAddress = await buyer.getAddress();
const registry = new Contract(config.contracts.ParticipantRegistry.address, config.contracts.ParticipantRegistry.abi, admin);
const marketplace = new Contract(config.contracts.Marketplace.address, config.contracts.Marketplace.abi, admin);
const wait = async (tx) => (await tx).wait();

const roleTx = [];
async function ensureRole(roleName, account) {
  const role = await registry[roleName + "_ROLE"]();
  if (await registry.hasRole(role, account)) return;
  const receipt = await wait(registry.verifyParticipant(account, role));
  roleTx.push(receipt.hash);
  console.log("Verified", roleName, account);
}
await ensureRole("FARMER", farmerAddress);
await ensureRole("INSPECTOR", inspectorAddress);
await ensureRole("BUYER", buyerAddress);

const lots = [
  { ref: "agrotrust-demo-v1/wheat-2400kg-grade-a", batchCode: "WHEAT-G1-2400", crop: "WHEAT", quantityKg: 2400, grade: 1, location: "Karachi Port Warehouse 7", pricePerKg: 250 },
  { ref: "agrotrust-demo-v1/basmati-1200kg-premium", batchCode: "RICE-G1-1200", crop: "RICE", quantityKg: 1200, grade: 1, location: "Lahore Grain Depot 3", pricePerKg: 420 },
  { ref: "agrotrust-demo-v1/maize-5000kg-feed-grade", batchCode: "MAIZE-G2-5000", crop: "MAIZE", quantityKg: 5000, grade: 2, location: "Faisalabad Silo 2", pricePerKg: 180 },
];
const fresh = [];
for (const lot of lots) {
  const lotRef = id(lot.ref);
  let record = await marketplace.getLot(lotRef);
  const entry = { ...lot, lotRef, txs: {} };
  if (Number(record.status) === 0) {
    const registered = await wait(marketplace.connect(farmer).registerLot(lotRef, id(lot.crop), lot.quantityKg, lot.grade));
    entry.txs.register = registered.hash;
    console.log("Registered on chain:", lot.crop, lot.quantityKg + " kg");
  }
  record = await marketplace.getLot(lotRef);
  if (!record.verified) {
    const verified = await wait(marketplace.connect(inspector).verifyLot(lotRef, id("certificate/" + lot.ref)));
    entry.txs.verify = verified.hash;
  }
  record = await marketplace.getLot(lotRef);
  if (Number(record.status) === 1) {
    const listed = await wait(marketplace.connect(farmer).listLot(lotRef, lot.pricePerKg));
    entry.txs.list = listed.hash;
  }
  if (entry.txs.register) fresh.push(entry);
}

// Mirror the chain records into the API database when the API is reachable.
async function session(signer) {
  const wallet = await signer.getAddress();
  const post = (path, body, token) => fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) }, body: JSON.stringify(body) });
  const challenge = await post("/auth/challenge", { wallet });
  if (!challenge.ok) throw new Error("API challenge failed");
  const { message } = await challenge.json();
  const signed = await post("/auth/session", { wallet, signature: await signer.signMessage(message) });
  if (!signed.ok) throw new Error("API sign-in failed");
  const { token } = await signed.json();
  return { token, post };
}
try {
  if (roleTx.length) {
    const { token, post } = await session(admin);
    for (const transactionHash of roleTx) await post("/participants/roles/sync", { transactionHash }, token);
  }
  if (fresh.length) {
    const farmerSession = await session(farmer);
    const lotsByRef = new Map();
    for (const lot of fresh) {
      const response = await farmerSession.post("/marketplace/lots", { lotRef: lot.lotRef, batchCode: lot.batchCode, crop: lot.crop,
        quantityKg: lot.quantityKg, grade: lot.grade, location: lot.location, transactionHash: lot.txs.register }, farmerSession.token);
      const created = await response.json();
      if (!response.ok) throw new Error(created.error || "Lot mirror failed");
      lotsByRef.set(lot.lotRef, { ...lot, id: created.id });
    }
    const inspectorSession = await session(inspector);
    for (const lot of lotsByRef.values()) {
      const response = await inspectorSession.post(`/marketplace/lots/${lot.id}/verify`, { certificateHash: id("certificate/" + lot.ref), transactionHash: lot.txs.verify }, inspectorSession.token);
      if (!response.ok) throw new Error((await response.json()).error || "Verification mirror failed");
      const listed = await farmerSession.post("/marketplace/listings", { lotId: lot.id, pricePerKg: lot.pricePerKg, transactionHash: lot.txs.list }, farmerSession.token);
      if (!listed.ok) throw new Error((await listed.json()).error || "Listing mirror failed");
    }
  }
  console.log("API database updated (when changes were made).");
} catch (error) {
  console.log("API not reachable; chain data seeded only (" + error.message + ").");
}
console.log("Admin:", adminAddress, "| Inspector:", inspectorAddress, "| Farmer:", farmerAddress, "| Buyer:", buyerAddress);
