import { randomBytes } from "node:crypto";
import express from "express";
import { getAddress, isHexString, verifyMessage } from "ethers";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxImage = 5 * 1024 * 1024;
const lower = (address) => getAddress(address).toLowerCase();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function address(value) {
  try { return lower(value); } catch { fail(400, "Expected a wallet address"); }
}

function digest(value) {
  if (typeof value !== "string" || !isHexString(value, 32) || /^0x0+$/.test(value)) fail(400, "Expected a nonzero bytes32 reference");
  return value.toLowerCase();
}

export function createApp({ db, chain, modelUrl = "http://127.0.0.1:8000", request = fetch }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  const challenges = new Map();
  const sessions = new Map();

  function remember(map, key, data, milliseconds) {
    const now = Date.now();
    for (const [item, entry] of map) if (entry.until <= now) map.delete(item);
    if (map.size >= 2048 && !map.has(key)) fail(429, "Try again later");
    map.set(key, { ...data, until: now + milliseconds });
  }

  app.get("/health", (_req, res) => res.json({ status: "online" }));

  app.post("/auth/challenge", (req, res) => {
    const wallet = address(req.body?.wallet);
    const nonce = randomBytes(24).toString("hex");
    const message = ["AgroTrust local API sign-in", "Chain: 31337", "Wallet: " + wallet,
      "Nonce: " + nonce, "Expires: " + new Date(Date.now() + 120000).toISOString()].join("\n");
    remember(challenges, wallet, { message }, 120000);
    res.json({ message });
  });

  app.post("/auth/session", (req, res) => {
    const wallet = address(req.body?.wallet);
    const entry = challenges.get(wallet);
    if (!entry || entry.until <= Date.now()) fail(401, "Challenge expired");
    let recovered;
    try { recovered = lower(verifyMessage(entry.message, req.body?.signature)); }
    catch { fail(401, "Invalid wallet signature"); }
    if (recovered !== wallet) fail(401, "Invalid wallet signature");
    challenges.delete(wallet);
    const token = randomBytes(32).toString("hex");
    remember(sessions, token, { wallet }, 30 * 60000);
    res.json({ token, expiresIn: 1800 });
  });

  function authenticate(req, _res, next) {
    const entry = sessions.get(req.get("authorization")?.replace(/^Bearer /, ""));
    if (!entry || entry.until <= Date.now()) fail(401, "Sign in with a wallet first");
    req.wallet = entry.wallet;
    next();
  }

  async function inspector(req, _res, next) {
    if (!await chain.isInspector(req.wallet)) fail(403, "An authorized inspector is required");
    next();
  }

  app.get("/inspections", authenticate, async (req, res) => {
    const all = req.query.queue === "true";
    if (all && !await chain.isInspector(req.wallet)) fail(403, "An authorized inspector is required");
    res.json(await db.inspection.findMany({
      where: all ? { OR: [{ status: "REQUESTED" }, { inspector: req.wallet }] } : { requester: req.wallet },
      orderBy: { createdAt: "desc" }, take: 50,
    }));
  });

  app.post("/inspections", authenticate, async (req, res) => {
    res.status(201).json(await db.inspection.create({
      data: { requester: req.wallet, lotRef: digest(req.body?.lotRef) },
    }));
  });

  app.post("/inspections/:id/approve", authenticate, inspector, async (req, res) => {
    if (!uuid.test(req.params.id)) fail(400, "Invalid inspection ID");
    const changed = await db.inspection.updateMany({
      where: { id: req.params.id, status: "REQUESTED" },
      data: { status: "APPROVED", inspector: req.wallet, reportHash: digest(req.body?.reportHash) },
    });
    if (!changed.count) fail(409, "Inspection must be awaiting approval");
    res.json(await db.inspection.findUnique({ where: { id: req.params.id } }));
  });

  app.post("/inspections/:id/certificate", authenticate, inspector, async (req, res) => {
    if (!uuid.test(req.params.id)) fail(400, "Invalid inspection ID");
    const item = await db.inspection.findUnique({ where: { id: req.params.id } });
    if (!item || item.status !== "APPROVED" || item.inspector !== req.wallet) {
      fail(409, "Only the approving inspector may record a certificate for this approved inspection");
    }
    const transactionHash = digest(req.body?.transactionHash);
    const certificate = await chain.certificateFromTransaction(transactionHash);
    if (!certificate || certificate.issuer !== req.wallet || certificate.lotRef !== item.lotRef
      || certificate.reportHash !== item.reportHash || !certificate.valid) {
      fail(422, "Confirmed certificate must match the approved inspector, lot and report");
    }
    const changed = await db.inspection.updateMany({
      where: { id: item.id, status: "APPROVED" },
      data: { status: "CERTIFIED", certificateId: certificate.id, transactionHash },
    });
    if (!changed.count) fail(409, "Inspection already certified");
    res.json(await db.inspection.findUnique({ where: { id: item.id } }));
  });

  app.get("/certificates/:id", async (req, res) => {
    if (!/^[1-9]\d{0,76}$/.test(req.params.id) || BigInt(req.params.id) >= 2n ** 256n) fail(400, "Invalid certificate ID");
    const entry = await chain.certificate(req.params.id);
    if (!entry) fail(404, "Certificate not found");
    res.json(entry);
  });

  app.post("/predict", authenticate, express.raw({ type: () => true, limit: maxImage }), async (req, res) => {
    const mime = req.get("content-type");
    if (!allowed.has(mime) || !Buffer.isBuffer(req.body) || !req.body.length) fail(415, "Upload JPEG, PNG or WebP bytes");
    const form = new FormData();
    form.set("image", new Blob([req.body], { type: mime }), "grain");
    let response;
    try { response = await request(modelUrl + "/predict", { method: "POST", body: form, signal: AbortSignal.timeout(10000) }); }
    catch { fail(503, "Prediction service is unavailable"); }
    const prediction = await response.json().catch(() => null);
    if (!response.ok) fail(response.status < 500 ? response.status : 503, prediction?.detail || "Prediction unavailable");
    res.json({ ...prediction, advisory: true });
  });

  app.get("/negotiations", authenticate, async (req, res) => {
    res.json(await db.negotiation.findMany({
      where: { OR: [{ opener: req.wallet }, { counterparty: req.wallet }] },
      orderBy: { createdAt: "desc" }, take: 50,
    }));
  });

  app.post("/negotiations", authenticate, async (req, res) => {
    const counterparty = address(req.body?.counterparty);
    if (counterparty === req.wallet) fail(400, "Choose another party");
    const auctionRef = digest(req.body?.auctionRef);
    res.status(201).json(await db.negotiation.create({ data: { opener: req.wallet, counterparty, auctionRef } }));
  });

  async function participant(req, _res, next) {
    if (!uuid.test(req.params.id)) fail(400, "Invalid negotiation ID");
    const item = await db.negotiation.findUnique({ where: { id: req.params.id } });
    if (!item || (item.opener !== req.wallet && item.counterparty !== req.wallet)) fail(404, "Negotiation not found");
    next();
  }

  app.get("/negotiations/:id/messages", authenticate, participant, async (req, res) => {
    res.json(await db.message.findMany({
      where: { negotiationId: req.params.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
    }));
  });

  app.post("/negotiations/:id/messages", authenticate, participant, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 2000) fail(400, "Message must contain 1 to 2000 characters");
    res.status(201).json(await db.message.create({
      data: { negotiationId: req.params.id, author: req.wallet, text },
    }));
  });

  app.use((error, _req, res, _next) => {
    if (error.code === "P2002") return res.status(409).json({ error: "Transaction already recorded" });
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "Internal server error" : error.message });
  });
  return app;
}
