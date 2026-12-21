// Member 3 routes: escrow payments, invoices, dispute evidence, advisory risk assessment and audit log.
// All state-changing money logic lives on-chain; this API only reads confirmed chain data and keeps
// off-chain evidence files, payment-event history, risk results and the audit trail.
import express from "express";
import { formatEther, isHexString, keccak256 } from "ethers";

const evidenceTypes = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const maxEvidence = 5 * 1024 * 1024;
const orderPattern = /^[1-9]\d{0,17}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const omitContent = { content: true };

export function registerMember3(app, { db, chain, authenticate, fail, request, riskUrl }) {
  const evidenceBody = express.raw({ type: () => true, limit: maxEvidence });

  function escrow() {
    if (!chain.escrow) fail(503, "Escrow contracts are not deployed on this network");
    return chain.escrow;
  }
  const audit = (actor, action, entity, entityId, detail = null) =>
    db.auditLog.create({ data: { actor, action, entity, entityId: String(entityId), detail } });

  function orderId(value) {
    if (!orderPattern.test(String(value))) fail(400, "Invalid order ID");
    return String(value);
  }
  async function loadOrder(id) {
    const order = await escrow().order(orderId(id));
    if (!order) fail(404, "Escrow order not found");
    return order;
  }
  async function roleIn(wallet, order) {
    if (wallet === order.buyer) return "buyer";
    if (wallet === order.seller) return "seller";
    if (await escrow().isArbitrator(wallet)) return "arbitrator";
    if (await escrow().isAdministrator(wallet)) return "administrator";
    return null;
  }
  async function member(req, order) {
    const role = await roleIn(req.wallet, order);
    if (!role) fail(403, "Only the buyer, seller or an authorized reviewer can view this order");
    return role;
  }
  async function reviewer(req, _res, next) {
    const wallet = req.wallet;
    if (!await escrow().isArbitrator(wallet) && !await escrow().isAdministrator(wallet)) fail(403, "An authorized reviewer is required");
    next();
  }

  // ---------------------------------------------------------------- orders and payment events

  app.get("/escrow/orders/:id", authenticate, async (req, res) => {
    const order = await loadOrder(req.params.id);
    res.json({ ...order, role: await member(req, order) });
  });

  app.post("/payments/events", authenticate, async (req, res) => {
    const hash = req.body?.transactionHash;
    if (typeof hash !== "string" || !isHexString(hash, 32)) fail(400, "Expected a transaction hash");
    const events = await escrow().eventsFromTransaction(hash);
    if (!events?.length) fail(404, "No escrow events in a confirmed transaction");
    for (const id of new Set(events.map((event) => event.orderId))) await member(req, await loadOrder(id));
    await db.paymentEvent.createMany({ data: events.map((event) => ({ ...event, recordedBy: req.wallet })), skipDuplicates: true });
    await audit(req.wallet, "payment-events.recorded", "transaction", hash, { events: events.map((event) => event.name) });
    res.status(201).json(await db.paymentEvent.findMany({ where: { transactionHash: hash }, orderBy: { logIndex: "asc" } }));
  });

  app.get("/payments/events", authenticate, async (req, res) => {
    const order = await loadOrder(req.query.orderId);
    await member(req, order);
    res.json(await db.paymentEvent.findMany({ where: { orderId: order.id }, orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }], take: 200 }));
  });

  app.get("/invoices/:orderId", authenticate, async (req, res) => {
    const order = await loadOrder(req.params.orderId);
    const role = await member(req, order);
    if (order.status === "Created" || order.status === "Cancelled") fail(409, "An invoice exists only for funded orders");
    const events = await db.paymentEvent.findMany({ where: { orderId: order.id }, orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }], take: 200 });
    res.json({
      number: "AGRO-" + order.chainId + "-" + order.id.padStart(6, "0"), viewedAs: role, chainId: order.chainId, escrowContract: order.escrow,
      orderId: order.id, buyer: order.buyer, seller: order.seller, lotRef: order.lotRef, auction: order.source ? { contract: order.source, id: order.sourceId } : null,
      priceWei: order.price, priceEth: formatEther(order.price), status: order.status,
      settlement: { Funded: "Held in escrow", Delivered: "Held in escrow, awaiting buyer acceptance", Disputed: "Frozen for dispute",
        Released: "Released to seller", Refunded: "Refunded to buyer", Resolved: "Settled by arbitrator" }[order.status],
      confirmedTransactions: events.map((event) => ({ event: event.name, transactionHash: event.transactionHash, blockNumber: event.blockNumber, amountWei: event.amount })),
      notice: "Test ETH on a local Hardhat chain has no monetary value. This is a demonstration record, not a tax invoice.",
    });
  });

  // ---------------------------------------------------------------- dispute evidence (files off-chain, hash on-chain)

  app.post("/disputes/:orderId/evidence", authenticate, evidenceBody, async (req, res) => {
    const order = await loadOrder(req.params.orderId);
    if (req.wallet !== order.buyer && req.wallet !== order.seller) fail(403, "Only the buyer or seller can upload evidence");
    if (!["Funded", "Delivered", "Disputed"].includes(order.status)) fail(409, "Evidence can be added only to funded or disputed orders");
    const mime = req.get("content-type")?.split(";")[0].trim();
    if (!evidenceTypes.has(mime) || !Buffer.isBuffer(req.body) || !req.body.length) fail(415, "Upload JPEG, PNG, WebP or PDF bytes");
    const hash = keccak256(new Uint8Array(req.body));
    if (await db.disputeEvidence.findFirst({ where: { orderId: order.id, hash }, select: { id: true } })) fail(409, "This evidence is already uploaded");
    if (await db.disputeEvidence.count({ where: { orderId: order.id, uploader: req.wallet } }) >= 20) fail(429, "Evidence limit reached for this order");
    const row = await db.disputeEvidence.create({ data: { orderId: order.id, uploader: req.wallet, hash, mime, content: req.body }, omit: omitContent });
    await audit(req.wallet, "evidence.uploaded", "order", order.id, { hash, mime, bytes: req.body.length });
    res.status(201).json(row);
  });

  app.get("/disputes/:orderId/evidence", authenticate, async (req, res) => {
    const order = await loadOrder(req.params.orderId);
    await member(req, order);
    res.json(await db.disputeEvidence.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" }, take: 100, omit: omitContent }));
  });

  app.get("/disputes/evidence/:id/file", authenticate, async (req, res) => {
    if (!uuid.test(req.params.id)) fail(400, "Invalid evidence ID");
    const row = await db.disputeEvidence.findUnique({ where: { id: req.params.id } });
    if (!row) fail(404, "Evidence not found");
    await member(req, await loadOrder(row.orderId));
    const bytes = Buffer.from(row.content);
    if (keccak256(new Uint8Array(bytes)) !== row.hash) fail(409, "Stored evidence no longer matches its recorded hash");
    res.set({ "Content-Type": row.mime, "X-Evidence-Hash": row.hash, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" }).send(bytes);
  });

  // ---------------------------------------------------------------- advisory risk assessment (FR-20, FR-21)

  async function buildFeatures(order) {
    const price = BigInt(order.price);
    const reserve = order.reserve ? BigInt(order.reserve) : null;
    const pct = reserve ? Number(((price - reserve) * 10000n) / reserve) / 100 : 0;
    const stats = await escrow().partyStats(order.buyer);
    return { order_value_eth: Number(formatEther(price)), price_vs_reserve_pct: Math.max(-100, pct), party_cancel_rate: stats.cancelRate,
      party_orders_7d: stats.orders7d, hours_create_to_fund: await escrow().hoursCreateToFund(order.id) };
  }

  app.post("/risk/assess", authenticate, reviewer, async (req, res) => {
    const order = await loadOrder(req.body?.orderId);
    const features = await buildFeatures(order);
    let result = { status: "unavailable", riskScore: null, flagged: null, modelVersion: null, reasons: [] };
    try {
      const response = await request(riskUrl + "/predict/risk", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.id, ...features }), signal: AbortSignal.timeout(5000) });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.status === "ok" && Number.isFinite(body.risk_score) && typeof body.model_version === "string") {
        result = { status: "ok", riskScore: body.risk_score, flagged: !!body.flagged, modelVersion: body.model_version,
          reasons: Array.isArray(body.reason_indicators) ? body.reason_indicators.slice(0, 10).map(String) : [] };
      }
    } catch { /* an unavailable model never blocks trading or settlement */ }
    const row = await db.riskAssessment.create({ data: { orderId: order.id, requestedBy: req.wallet, features, ...result } });
    await audit(req.wallet, "risk.assessed", "order", order.id, { status: result.status, riskScore: result.riskScore });
    res.status(201).json(row);
  });

  app.get("/risk/assessments", authenticate, reviewer, async (req, res) => {
    const review = ["PENDING", "CLEARED", "ESCALATED"].includes(req.query.review) ? req.query.review : undefined;
    res.json(await db.riskAssessment.findMany({ where: review ? { review } : {}, orderBy: { createdAt: "desc" }, take: 100 }));
  });

  app.post("/risk/assessments/:id/review", authenticate, reviewer, async (req, res) => {
    if (!uuid.test(req.params.id)) fail(400, "Invalid assessment ID");
    const decision = req.body?.decision;
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (!["CLEARED", "ESCALATED"].includes(decision) || !note || note.length > 1000) fail(400, "Provide a decision and a note of 1 to 1000 characters");
    if (!await db.riskAssessment.findUnique({ where: { id: req.params.id }, select: { id: true } })) fail(404, "Assessment not found");
    // Only the review fields change: the original score, features and model version stay untouched.
    const changed = await db.riskAssessment.updateMany({ where: { id: req.params.id, review: "PENDING" },
      data: { review: decision, reviewedBy: req.wallet, reviewNote: note, reviewedAt: new Date() } });
    if (!changed.count) fail(409, "Assessment already reviewed");
    await audit(req.wallet, "risk.reviewed", "assessment", req.params.id, { decision });
    res.json(await db.riskAssessment.findUnique({ where: { id: req.params.id } }));
  });

  app.get("/audit", authenticate, reviewer, async (_req, res) => {
    res.json(await db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }));
  });
}
