import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";
import { deadlineFromLatest } from "../src/local-auction.mjs";

// Idempotent demo data for Member 4's pages. Local Hardhat chain only.
// Roles (Hardhat unlocked accounts): #3 farmer, #4 buyer, #2 inspector, #7 warehouse manager, #8 and #9 carriers.
const read = async (file, fallback) => JSON.parse(await readFile(file ?? fallback, "utf8"));
const base = await read(process.env.AGROTRUST_DEPLOYMENT, new URL("../public/local-deployment.json", import.meta.url));
const sc = await read(process.env.AGROTRUST_SUPPLYCHAIN, new URL("../public/local-supplychain.json", import.meta.url));
const api = process.env.AGROTRUST_API ?? "http://127.0.0.1:3001";
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const [admin, , inspector, farmer, buyer, , , manager, carrier, carrier2] = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => provider.getSigner(i)));
const at = (entry, signer) => new Contract(entry.address, entry.abi, signer);
const certs = at(base.contracts.QualityCertificate, admin);
const receipts = at(sc.contracts.WarehouseReceipt, admin);
const supply = at(sc.contracts.SupplyChain, admin);
const escrow = at(sc.contracts.MockEscrowStatus, admin);
const wait = async (tx) => (await tx).wait();

await wait(certs.setInspector(await inspector.getAddress(), true));
await wait(receipts.setManager(await manager.getAddress(), true));
for (const c of [carrier, carrier2]) await wait(supply.setCarrier(await c.getAddress(), true));

// Same lot references as Member 2's demo auctions so passports and auctions line up.
const lots = [
  { ref: "agrotrust-demo-v1/wheat-2400kg-grade-a", commodity: "Punjab bread wheat", kg: 2400, stage: "transit", location: "Karachi Port Warehouse 7" },
  { ref: "agrotrust-demo-v1/basmati-1200kg-premium", commodity: "Basmati paddy", kg: 1200, stage: "stock", location: "Lahore Grain Depot 3" },
  { ref: "agrotrust-demo-v1/maize-5000kg-feed-grade", commodity: "Yellow maize", kg: 5000, stage: "assigned", location: "Faisalabad Silo 2" },
];
const fresh = [];
for (const lot of lots) {
  const lotRef = id(lot.ref);
  if ((await receipts.receiptOfLot(lotRef)) !== 0n) { console.log("Already seeded:", lot.commodity); continue; }
  const now = (await provider.getBlock("latest")).timestamp;
  const issued = await wait(certs.connect(inspector).issue(lotRef, id("report/" + lot.ref), deadlineFromLatest(now, 90 * 86400)));
  const certId = certs.interface.parseLog(issued.logs[0]).args.id;
  const minted = await wait(receipts.connect(manager).mint(await farmer.getAddress(), lotRef, certId, lot.kg, id("warehouse/" + lot.location)));
  const receiptId = receipts.interface.parseLog(minted.logs.find((l) => receipts.interface.parseLog(l)?.name === "ReceiptMinted")).args.id;
  const record = { ...lot, lotRef, mintTx: minted.hash, receiptId, txs: {} };
  if (lot.stage !== "stock") {
    const order = id("order/" + lot.ref);
    await wait(receipts.connect(farmer).reserve(receiptId, order));
    await wait(escrow.setFunded(order, true));
    const created = await wait(supply.connect(manager).createShipment(order, receiptId, await carrier.getAddress(), await buyer.getAddress()));
    const shipmentId = supply.interface.parseLog(created.logs.find((l) => supply.interface.parseLog(l)?.name === "ShipmentCreated")).args.id;
    record.txs.create = created.hash;
    if (lot.stage === "transit") {
      record.txs.collect = (await wait(supply.connect(carrier).collect(shipmentId, id("collected/" + lot.ref)))).hash;
      record.txs.checkpoint = (await wait(supply.connect(carrier).recordCheckpoint(shipmentId, id("hyderabad-toll-plaza")))).hash;
    }
  }
  fresh.push(record);
  console.log("Seeded on chain:", lot.commodity, "(" + lot.stage + ")");
}

// Mirror the new records into the API database when the API is reachable.
async function session(signer) {
  const wallet = await signer.getAddress();
  const post = (path, body, token) => fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) }, body: JSON.stringify(body) });
  const { message } = await (await post("/auth/challenge", { wallet })).json();
  const { token } = await (await post("/auth/session", { wallet, signature: await signer.signMessage(message) })).json();
  return { token, post };
}
if (fresh.length) {
  try {
    const { token, post } = await session(manager);
    for (const lot of fresh) {
      const deposit = await (await post("/inventory/deposits", { lotRef: lot.lotRef, commodity: lot.commodity, location: lot.location, depositor: await farmer.getAddress(), quantityKg: lot.kg }, token)).json();
      if (deposit.id) await post(`/inventory/${deposit.id}/receipt`, { transactionHash: lot.mintTx }, token);
      if (lot.txs.create) {
        const shipment = await (await post("/shipments", { transactionHash: lot.txs.create }, token)).json();
        for (const hash of [lot.txs.collect, lot.txs.checkpoint].filter(Boolean)) await post(`/shipments/${shipment.id}/sync`, { transactionHash: hash }, token);
      }
    }
    console.log("API database updated.");
  } catch (error) { console.log("API not reachable; chain data seeded only (" + error.message + ").");  }
}
console.log("Warehouse manager:", await manager.getAddress(), "| Carrier:", await carrier.getAddress(), "| Farmer:", await farmer.getAddress(), "| Buyer:", await buyer.getAddress());
