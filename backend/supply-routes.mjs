import { keccak256, getAddress, isHexString } from "ethers";
import express from "express";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxProof = 5 * 1024 * 1024;
const maxKg = 1_000_000_000;
const proofTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const zeroHash = /^0x0+$/;

/** Detect the real type from magic bytes so a renamed file cannot masquerade as a proof document. */
export function sniff(bytes) {
  if (bytes.length > 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

export function registerSupplyRoutes(app, { db, chain, supply, authenticate, fail, request = fetch, deliveryUrl = "http://127.0.0.1:8001" }) {
  const address = (value) => { try { return getAddress(value).toLowerCase(); } catch { fail(400, "Expected a wallet address"); } };
  const digest = (value) => {
    if (typeof value !== "string" || !isHexString(value, 32) || zeroHash.test(value)) fail(400, "Expected a nonzero bytes32 value");
    return value.toLowerCase();
  };
  const id = (value) => { if (!uuid.test(value)) fail(400, "Invalid identifier"); return value; };
  const text = (value, name, max) => {
    const clean = typeof value === "string" ? value.trim() : "";
    if (!clean || clean.length > max) fail(400, `${name} must contain 1 to ${max} characters`);
    return clean;
  };
  const kilograms = (value) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > maxKg) fail(400, "Quantity must be a whole number of kilograms from 1 to 1,000,000,000");
    return value;
  };
  const audit = (actor, action, entity, entityId, transactionHash = null) =>
    db.auditLog.create({ data: { actor, action, entity, entityId, transactionHash } });

  async function currentEvents(shipment) {
    const records = await supply.shipmentHistory(shipment.chainShipmentId);
    await db.custodyEvent.createMany({ data: records.map((record) => ({
      shipmentId: shipment.id, kind: record.kind, detail: record.detail ?? null, actor: record.actor,
      counterparty: record.counterparty ?? null, ref: record.ref ?? null, transactionHash: record.transactionHash,
      logIndex: record.logIndex, createdAt: new Date(record.timestamp * 1000),
    })), skipDuplicates: true });
    const stored = await events(shipment.id);
    return records.map((record) => {
      const event = stored.find((candidate) => candidate.transactionHash === record.transactionHash && candidate.logIndex === record.logIndex);
      if (!event) throw new Error("Could not persist an active-chain shipment event");
      return { ...event, kind: record.kind, detail: record.detail ?? null, actor: record.actor,
        counterparty: record.counterparty ?? null, ref: record.ref ?? null, createdAt: new Date(record.timestamp * 1000) };
    });
  }

  async function manager(req, _res, next) {
    if (!await supply.isManager(req.wallet)) fail(403, "An authorized warehouse manager is required");
    next();
  }
  const isParty = async (shipment, wallet) =>
    [shipment.buyer, shipment.carrier, shipment.custodian, shipment.pendingCustodian].includes(wallet) || await supply.isManager(wallet);
  async function shipmentFor(req) {
    let shipment = await db.shipment.findUnique({ where: { id: id(req.params.id) } });
    if (shipment) {
      const onChain = await supply.shipment(shipment.chainShipmentId);
      if (onChain) shipment = await db.shipment.update({ where: { id: shipment.id }, data: {
        status: onChain.status, custodian: onChain.custodian, pendingCustodian: onChain.pendingCustodian, proofHash: onChain.proofHash,
      } });
    }
    // A non-party gets the same answer as an unknown shipment so identifiers cannot be probed.
    if (!shipment || !await isParty(shipment, req.wallet)) fail(404, "Shipment not found");
    return shipment;
  }
  async function lotFor(req) {
    const lot = await db.inventoryLot.findUnique({ where: { id: id(req.params.id) } });
    if (!lot || (lot.depositor !== req.wallet && !await supply.isManager(req.wallet))) fail(404, "Inventory lot not found");
    return lot;
  }

  // ---- Inventory (FR-28) ---------------------------------------------------------------

  app.get("/inventory", authenticate, async (req, res) => {
    const all = await supply.isManager(req.wallet);
    res.json(await db.inventoryLot.findMany({ where: all ? {} : { depositor: req.wallet }, orderBy: { createdAt: "desc" }, take: 100 }));
  });

  app.post("/inventory/deposits", authenticate, manager, async (req, res) => {
    const quantityKg = kilograms(req.body?.quantityKg);
    const data = { lotRef: digest(req.body?.lotRef), commodity: text(req.body?.commodity, "Commodity", 80),
      location: text(req.body?.location, "Location", 120), depositor: address(req.body?.depositor),
      quantityKg, availableKg: quantityKg, createdBy: req.wallet };
    let lot;
    try {
      lot = await db.inventoryLot.create({ data: { ...data, movements: { create: { kind: "DEPOSIT", quantityKg, actor: req.wallet, note: "Initial deposit" } } } });
    } catch (error) {
      if (error.code === "P2002") fail(409, "This lot reference is already registered");
      throw error;
    }
    await audit(req.wallet, "inventory.deposit", "InventoryLot", lot.id);
    res.status(201).json(lot);
  });

  app.post("/inventory/:id/withdrawals", authenticate, manager, async (req, res) => {
    const quantityKg = kilograms(req.body?.quantityKg);
    const lot = await lotFor(req);
    if (lot.receiptId) {
      const receipt = await supply.receipt(lot.receiptId);
      if (receipt?.status !== "REDEEMED") fail(409, "Redeem the warehouse receipt before releasing receipted stock");
    }
    const idempotencyKey = typeof req.body?.idempotencyKey === "string"
      ? req.body.idempotencyKey.trim()
      : String(req.header("idempotency-key") ?? "").trim();
    if (!idempotencyKey) fail(400, "An idempotency key is required for withdrawals");
    if (idempotencyKey.length > 200) fail(400, "Idempotency key must not exceed 200 characters");
    const prior = await db.inventoryMovement.findFirst({ where: { idempotencyKey } });
    if (prior) {
      if (prior.lotId !== lot.id) fail(409, "This idempotency key was already used for another withdrawal");
      return res.json(await db.inventoryLot.findUnique({ where: { id: lot.id } }));
    }
    const updated = await db.$transaction(async (tx) => {
      const changed = await tx.inventoryLot.updateMany({ where: { id: lot.id, availableKg: { gte: quantityKg } }, data: { availableKg: { decrement: quantityKg } } });
      if (!changed.count) fail(409, "Withdrawal exceeds the available quantity");
      await tx.inventoryMovement.create({ data: { lotId: lot.id, kind: "WITHDRAWAL", quantityKg, actor: req.wallet, idempotencyKey, note: typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 200) || null : null } });
      return tx.inventoryLot.findUnique({ where: { id: lot.id } });
    });
    await audit(req.wallet, "inventory.withdraw", "InventoryLot", lot.id);
    res.json(updated);
  });

  app.get("/inventory/:id/ledger", authenticate, async (req, res) => {
    const lot = await lotFor(req);
    const movements = await db.inventoryMovement.findMany({ where: { lotId: lot.id }, orderBy: { createdAt: "asc" } });
    const balanceKg = movements.reduce((sum, m) => sum + (m.kind === "DEPOSIT" ? m.quantityKg : -m.quantityKg), 0);
    res.json({ lot, movements, balanceKg, reconciled: balanceKg === lot.availableKg });
  });

  app.post("/inventory/:id/receipt", authenticate, manager, async (req, res) => {
    const lot = await lotFor(req);
    if (lot.receiptId) fail(409, "A receipt is already linked to this lot");
    const transactionHash = digest(req.body?.transactionHash);
    const receipt = await supply.receiptFromTransaction(transactionHash);
    if (!receipt || receipt.lotRef !== lot.lotRef || receipt.quantityKg !== lot.quantityKg) {
      fail(422, "Confirmed receipt must match this lot reference and deposited quantity");
    }
    await db.inventoryLot.updateMany({ where: { id: lot.id, receiptId: null }, data: { receiptId: receipt.id, receiptTx: transactionHash } });
    await audit(req.wallet, "receipt.link", "InventoryLot", lot.id, transactionHash);
    res.json(await db.inventoryLot.findUnique({ where: { id: lot.id } }));
  });

  // ---- Shipments and custody (FR-33 to FR-35) ----------------------------------------

  const events = (shipmentId) => db.custodyEvent.findMany({ where: { shipmentId }, orderBy: [{ createdAt: "asc" }, { logIndex: "asc" }] });
  const eventRows = (shipmentId, records, transactionHash) => records.map((e) => ({ shipmentId, kind: e.kind, detail: e.detail ?? null,
    actor: e.actor, counterparty: e.counterparty ?? null, ref: e.ref ?? null, transactionHash, logIndex: e.logIndex, createdAt: new Date(e.timestamp * 1000) }));

  app.get("/shipments", authenticate, async (req, res) => {
    const all = await supply.isManager(req.wallet);
    const rows = await db.shipment.findMany({ where: {}, orderBy: { createdAt: "desc" }, take: 100 });
    const synchronized = await Promise.all(rows.map(async (shipment) => {
      const onChain = await supply.shipment(shipment.chainShipmentId);
      if (!onChain) return shipment;
      return db.shipment.update({ where: { id: shipment.id }, data: {
        status: onChain.status, custodian: onChain.custodian, pendingCustodian: onChain.pendingCustodian, proofHash: onChain.proofHash,
      } });
    }));
    const visible = all ? synchronized : synchronized.filter((shipment) =>
      [shipment.buyer, shipment.carrier, shipment.custodian, shipment.pendingCustodian].includes(req.wallet));
    res.json(visible);
  });

  app.post("/shipments", authenticate, manager, async (req, res) => {
    const transactionHash = digest(req.body?.transactionHash);
    const existing = await db.shipment.findUnique({ where: { createdTx: transactionHash } });
    if (existing) return res.json({ ...existing, events: await currentEvents(existing) }); // idempotent
    const records = await supply.shipmentEventsFromTransaction(transactionHash);
    const created = records.filter((e) => e.kind === "SHIPMENT_CREATED");
    const onChain = created.length === 1 ? await supply.shipment(created[0].chainId) : null;
    if (!onChain) fail(422, "A confirmed shipment creation transaction is required");
    const shipment = await db.shipment.create({ data: { chainShipmentId: onChain.id, orderRef: onChain.orderRef, lotRef: onChain.lotRef,
      receiptId: onChain.receiptId, buyer: onChain.buyer, carrier: onChain.carrier, custodian: onChain.custodian, pendingCustodian: onChain.pendingCustodian,
      status: onChain.status, proofHash: onChain.proofHash, createdTx: transactionHash } });
    await db.custodyEvent.createMany({ data: eventRows(shipment.id, records.filter((e) => e.chainId === onChain.id), transactionHash), skipDuplicates: true });
    await audit(req.wallet, "shipment.record", "Shipment", shipment.id, transactionHash);
    res.status(201).json({ ...shipment, events: await currentEvents(shipment) });
  });

  // Record any later confirmed transaction (collect, checkpoint, custody, delivery). Safe to repeat.
  app.post("/shipments/:id/sync", authenticate, async (req, res) => {
    const shipment = await shipmentFor(req);
    const transactionHash = digest(req.body?.transactionHash);
    const records = (await supply.shipmentEventsFromTransaction(transactionHash)).filter((e) => e.chainId === shipment.chainShipmentId);
    if (!records.length) fail(422, "No confirmed event for this shipment in that transaction");
    await db.custodyEvent.createMany({ data: eventRows(shipment.id, records, transactionHash), skipDuplicates: true });
    const onChain = await supply.shipment(shipment.chainShipmentId);
    const updated = await db.shipment.update({ where: { id: shipment.id }, data: {
      status: onChain.status, custodian: onChain.custodian, pendingCustodian: onChain.pendingCustodian, proofHash: onChain.proofHash,
    } });
    await audit(req.wallet, "shipment.sync", "Shipment", shipment.id, transactionHash);
    res.json({ ...updated, events: await currentEvents(updated) });
  });

  app.get("/shipments/:id", authenticate, async (req, res) => {
    const shipment = await shipmentFor(req);
    res.json({ ...shipment, events: await currentEvents(shipment) });
  });

  // ---- Proof of delivery (FR-37) -------------------------------------------------------

  const proofBody = express.raw({ type: () => true, limit: maxProof });

  app.put("/shipments/:id/proof", authenticate, proofBody, async (req, res) => {
    const shipment = await shipmentFor(req);
    if (![shipment.custodian, shipment.carrier].includes(req.wallet)) fail(403, "Only the carrier or current custodian may upload proof");
    if (!["COLLECTED", "IN_TRANSIT"].includes(shipment.status)) fail(409, "Proof can only be added before delivery is submitted");
    const mime = req.get("content-type");
    if (!proofTypes.has(mime) || !Buffer.isBuffer(req.body) || !req.body.length) fail(415, "Upload a PDF, JPEG, PNG or WebP file");
    if (sniff(req.body) !== mime) fail(415, "The file content does not match its declared type");
    const hash = keccak256(req.body);
    try {
      await db.shipmentEvidence.create({ data: { shipmentId: shipment.id, hash, mime, bytes: req.body, uploadedBy: req.wallet } });
    } catch (error) { if (error.code !== "P2002") throw error; } // same file again: same hash, nothing to do
    await audit(req.wallet, "proof.upload", "Shipment", shipment.id);
    res.status(201).json({ hash, mime, size: req.body.length });
  });

  async function evidenceFor(shipment, onChainHash) {
    const stored = await db.shipmentEvidence.findMany({ where: { shipmentId: shipment.id }, orderBy: { createdAt: "desc" }, take: 20 });
    return stored.find((item) => item.hash === onChainHash) ?? (onChainHash ? null : stored[0] ?? null);
  }

  app.get("/shipments/:id/proof", authenticate, async (req, res) => {
    const shipment = await shipmentFor(req);
    const item = await evidenceFor(shipment, (await supply.shipment(shipment.chainShipmentId))?.proofHash ?? null);
    if (!item) fail(404, "No proof file stored for this shipment");
    res.set("Cache-Control", "no-store").set("X-Content-Type-Options", "nosniff").type(item.mime).send(Buffer.from(item.bytes));
  });

  // Recompute the Keccak-256 of the stored file and compare it with the hash recorded on chain.
  app.get("/shipments/:id/proof/verify", authenticate, async (req, res) => {
    const shipment = await shipmentFor(req);
    const onChainHash = (await supply.shipment(shipment.chainShipmentId))?.proofHash ?? null;
    if (!onChainHash) return res.json({ submitted: false, message: "No proof hash has been recorded on chain yet." });
    const item = await evidenceFor(shipment, onChainHash);
    if (!item) return res.json({ submitted: true, stored: false, intact: false, tampered: false, onChainHash, message: "The proof file is not stored in this system." });
    const recomputedHash = keccak256(Buffer.from(item.bytes));
    const intact = recomputedHash === onChainHash;
    res.json({ submitted: true, stored: true, intact, tampered: !intact, onChainHash, storedHash: item.hash, recomputedHash });
  });

  // ---- Public QR passport (FR-36) ------------------------------------------------------

  const hits = new Map();
  function limited(req) {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.until <= now) hits.delete(key);
    const entry = hits.get(req.ip) ?? { count: 0, until: now + 60000 };
    entry.count += 1;
    hits.set(req.ip, entry);
    return entry.count > 60;
  }

  // Only identifiers, states, hashes and timestamps leave this route: no wallets, locations, quantities or files.
  app.get("/passport/:lotRef", async (req, res) => {
    if (limited(req)) fail(429, "Try again later");
    const lotRef = digest(req.params.lotRef);
    const receiptId = await supply.receiptOfLot(lotRef);
    const receipt = receiptId === "0" ? null : await supply.receipt(receiptId);
    const lot = await db.inventoryLot.findUnique({ where: { lotRef } });
    const shipment = await db.shipment.findFirst({ where: { lotRef } });
    if (!receipt && !lot && !shipment) fail(404, "No passport exists for this batch");
    const certificate = receipt ? await chain.certificate(receipt.certificateId) : null;
    const history = shipment ? await currentEvents(shipment) : [];
    res.json({
      lotRef, commodity: lot?.commodity ?? null,
      receipt: receipt && { id: receipt.id, status: receipt.status, issuedAt: receipt.issuedAt },
      certificate: certificate && { id: certificate.id, valid: certificate.valid, revoked: certificate.revoked,
        issuedAt: certificate.issuedAt, expiresAt: certificate.expiresAt, reportHash: certificate.reportHash, registry: certificate.registry, chainId: certificate.chainId },
      shipment: shipment && { status: shipment.status, proofRecorded: !!shipment.proofHash },
      custody: history.map((e) => ({ kind: e.kind, detail: e.detail, at: e.createdAt, transactionHash: e.transactionHash })),
      verification: { certificateValid: !!certificate?.valid, receiptOnChain: !!receipt, custodyEvents: history.length },
      notice: "A passport identifies recorded history. It does not prove the physical goods match the record.",
    });
  });

  // ---- Delivery delay prediction proxy (FR-39) -----------------------------------------

  app.post("/predict/delivery", authenticate, async (req, res) => {
    let response;
    try {
      response = await request(deliveryUrl + "/predict/delivery", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body ?? {}), signal: AbortSignal.timeout(10000) });
    } catch { fail(503, "Delivery prediction is unavailable"); }
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = typeof body?.detail === "string" ? body.detail : body?.detail?.detail;
      fail(response.status === 422 ? 400 : response.status < 500 ? response.status : 503, response.status === 422 ? "Check the shipment inputs" : detail || "Delivery prediction is unavailable");
    }
    if (typeof body?.delay_probability !== "number" || typeof body?.model_version !== "string") fail(502, "Prediction service returned invalid data");
    res.json(body);
  });
}
