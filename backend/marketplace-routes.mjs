import { getAddress, id, isHexString } from "ethers";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const zeroHash = /^0x0+$/;
const maxKg = 1_000_000_000;
const maxPrice = 1_000_000_000;
const crops = /^[A-Z0-9 -]{2,40}$/;

/**
 * Member 1: participant roles, direct-lot catalogue, fixed-price reservations, price history and forecasts.
 * Chain writes are signed by the user's AgroTrust wallet; the API verifies the confirmed transaction and
 * stores the searchable projection, the same pattern as inspections (Member 2) and supply chain (Member 4).
 */
export function registerMarketplaceRoutes(app, { db, marketplace, authenticate, fail, request = fetch, priceUrl = "http://127.0.0.1:8100" }) {
  const address = (value, name = "wallet address") => {
    try { return getAddress(value).toLowerCase(); } catch { fail(400, `Expected a ${name}`); }
  };
  const digest = (value, message = "Expected a nonzero bytes32 value") => {
    if (typeof value !== "string" || !isHexString(value, 32) || zeroHash.test(value)) fail(400, message);
    return value.toLowerCase();
  };
  const transactionHash = (value) => digest(value, "Expected a confirmed transaction hash");
  const rowId = (value, name = "record") => {
    if (typeof value !== "string" || !uuid.test(value)) fail(400, `Invalid ${name} ID`);
    return value;
  };
  const text = (value, name, min, max) => {
    const clean = typeof value === "string" ? value.trim() : "";
    if (clean.length < min || clean.length > max) fail(400, `${name} must contain ${min} to ${max} characters`);
    return clean;
  };
  const wholeKg = (value) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > maxKg) fail(400, "Quantity must be a whole number of kilograms from 1 to 1,000,000,000");
    return value;
  };
  const grade = (value) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > 5) fail(400, "Grade must be a whole number from 1 to 5");
    return value;
  };
  const price = (value) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > maxPrice) fail(400, "Price per kg must be a whole number from 1 to 1,000,000,000");
    return value;
  };
  const cropName = (value) => {
    const crop = text(typeof value === "string" ? value.toUpperCase() : value, "Crop", 2, 40);
    if (!crops.test(crop)) fail(400, "Crop may contain letters, digits, spaces and hyphens only");
    return crop;
  };
  const queryInt = (value, name, min, max) => {
    if (value === undefined || value === "") return undefined;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) fail(400, `${name} must be an integer from ${min} to ${max}`);
    return parsed;
  };
  const queryText = (value, name, max) => {
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || value.length > max) fail(400, `${name} must not exceed ${max} characters`);
    return value.trim();
  };
  const audit = (actor, action, entity, entityId, hash = null) =>
    db.auditLog.create({ data: { actor, action, entity, entityId: String(entityId), transactionHash: hash } });
  const needsMarketplace = () => { if (!marketplace) fail(503, "Marketplace contracts are not deployed"); };

  // ---- Participant roles (FR-01, FR-41) -------------------------------------------------------------

  app.get("/participants/me", authenticate, async (req, res) => {
    needsMarketplace();
    res.json({ wallet: req.wallet, roles: await marketplace.rolesOf(req.wallet) });
  });

  app.get("/participants/:wallet", async (req, res) => {
    needsMarketplace();
    const wallet = address(req.params.wallet);
    res.json({ wallet, roles: await marketplace.rolesOf(wallet) });
  });

  // Record the audit trail for a confirmed registry role grant or revocation signed by the admin wallet.
  app.post("/participants/roles/sync", authenticate, async (req, res) => {
    needsMarketplace();
    const hash = transactionHash(req.body?.transactionHash);
    const records = await marketplace.participantEventsFromTransaction(hash);
    if (!records.length) fail(422, "No confirmed participant role event in that transaction");
    if (records.some((record) => record.sender !== req.wallet)) fail(422, "Participant role transaction was signed by another wallet");
    for (const record of records) {
      await audit(req.wallet, record.kind === "PARTICIPANT_VERIFIED" ? "participant.verify" : "participant.revoke",
        "Participant", record.account, hash);
    }
    res.json({ recorded: records });
  });

  // ---- Direct lot catalogue and listings (FR-02, FR-03) ---------------------------------------------

  app.get("/marketplace/listings", async (req, res) => {
    const crop = req.query.crop === undefined || req.query.crop === "" ? undefined : cropName(req.query.crop);
    const gradeValue = queryInt(req.query.grade, "Grade", 1, 5);
    const location = queryText(req.query.location, "Location", 120);
    const minPrice = queryInt(req.query.minPrice, "Minimum price", 0, maxPrice);
    const maxPriceValue = queryInt(req.query.maxPrice, "Maximum price", 0, maxPrice);
    const page = queryInt(req.query.page, "Page", 1, 1_000_000) ?? 1;
    const pageSize = queryInt(req.query.pageSize, "Page size", 1, 50) ?? 12;
    if (minPrice !== undefined && maxPriceValue !== undefined && minPrice > maxPriceValue) fail(400, "Minimum price cannot exceed maximum price");
    const where = { status: "ACTIVE" };
    if (minPrice !== undefined || maxPriceValue !== undefined) {
      where.pricePerKg = { ...(minPrice !== undefined && { gte: minPrice }), ...(maxPriceValue !== undefined && { lte: maxPriceValue }) };
    }
    const batchWhere = {
      ...(crop && { crop }),
      ...(gradeValue !== undefined && { grade: gradeValue }),
      ...(location && { location: { contains: location, mode: "insensitive" } }),
    };
    if (Object.keys(batchWhere).length) where.batch = batchWhere;
    const [total, items] = await Promise.all([
      db.listing.count({ where }),
      db.listing.findMany({ where, include: { batch: true }, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    res.json({ total, page, pageSize, items });
  });

  app.get("/marketplace/lots/mine", authenticate, async (req, res) => {
    res.json(await db.commodityBatch.findMany({ where: { seller: req.wallet }, include: { listings: true }, orderBy: { createdAt: "desc" }, take: 100 }));
  });

  app.get("/marketplace/lots/pending", authenticate, async (_req, res) => {
    res.json(await db.commodityBatch.findMany({ where: { verified: false }, orderBy: { createdAt: "desc" }, take: 100 }));
  });

  app.post("/marketplace/lots", authenticate, async (req, res) => {
    needsMarketplace();
    const lotRef = digest(req.body?.lotRef, "Expected a nonzero bytes32 lot reference");
    const batchCode = text(req.body?.batchCode, "Batch code", 3, 60);
    const crop = cropName(req.body?.crop);
    const quantityKg = wholeKg(req.body?.quantityKg);
    const gradeValue = grade(req.body?.grade);
    const location = text(req.body?.location, "Location", 2, 120);
    const hash = transactionHash(req.body?.transactionHash);
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_REGISTERED" && record.batchId === lotRef);
    if (!event || event.sender !== req.wallet || event.seller !== req.wallet) {
      fail(422, "A confirmed lot registration transaction for this wallet is required");
    }
    if (event.cropCode !== id(crop).toLowerCase() || event.quantityKg !== quantityKg || event.grade !== gradeValue) {
      fail(422, "Lot details must match the confirmed registration transaction");
    }
    const prior = await db.commodityBatch.findFirst({ where: { registerTx: hash } });
    if (prior) {
      if (prior.lotRef !== lotRef) fail(409, "This transaction is already recorded for another lot");
      return res.json(prior);
    }
    if (await db.commodityBatch.findUnique({ where: { lotRef } })) fail(409, "This lot reference is already registered");
    if (await db.commodityBatch.findUnique({ where: { batchCode } })) fail(409, "This batch code is already used");
    let batch;
    try {
      batch = await db.commodityBatch.create({ data: { lotRef, batchCode, seller: req.wallet, crop, quantityKg, grade: gradeValue, location, registerTx: hash } });
    } catch (error) {
      if (error.code === "P2002") fail(409, "Lot reference, batch code or transaction is already recorded");
      throw error;
    }
    await audit(req.wallet, "marketplace.lot.register", "CommodityBatch", batch.id, hash);
    res.status(201).json(batch);
  });

  app.post("/marketplace/lots/:id/verify", authenticate, async (req, res) => {
    needsMarketplace();
    const idValue = rowId(req.params.id, "lot");
    const certificateHash = digest(req.body?.certificateHash, "Expected a nonzero certificate hash");
    const hash = transactionHash(req.body?.transactionHash);
    const batch = await db.commodityBatch.findUnique({ where: { id: idValue } });
    if (!batch) fail(404, "Lot not found");
    if (batch.verifyTx === hash) return res.json(batch);
    if (batch.verified) fail(409, "Lot is already verified");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_VERIFIED" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet || event.inspector !== req.wallet || event.certificateHash !== certificateHash) {
      fail(422, "Confirmed lot verification must come from the inspecting wallet for this lot and certificate");
    }
    const updated = await db.commodityBatch.update({ where: { id: batch.id }, data: { verified: true, certificateHash, verifyTx: hash } });
    await audit(req.wallet, "marketplace.lot.verify", "CommodityBatch", batch.id, hash);
    res.json(updated);
  });

  app.post("/marketplace/listings", authenticate, async (req, res) => {
    needsMarketplace();
    const lotId = rowId(req.body?.lotId, "lot");
    const pricePerKg = price(req.body?.pricePerKg);
    const hash = transactionHash(req.body?.transactionHash);
    const batch = await db.commodityBatch.findUnique({ where: { id: lotId } });
    if (!batch || batch.seller !== req.wallet) fail(404, "Lot not found");
    if (!batch.verified) fail(409, "Lot must be verified by an inspector before listing");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_LISTED" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet || event.pricePerKg !== pricePerKg) {
      fail(422, "Confirmed listing must be signed by the seller at this price per kg");
    }
    const prior = await db.listing.findFirst({ where: { listedTx: hash } });
    if (prior) return res.json(prior);
    if (await db.listing.findFirst({ where: { batchId: batch.id, status: "SOLD" } })) fail(409, "This lot has already been sold");
    const active = await db.listing.findFirst({ where: { batchId: batch.id, status: "ACTIVE" } });
    if (active) {
      const updated = await db.listing.update({ where: { id: active.id }, data: { pricePerKg, listedTx: hash } });
      await audit(req.wallet, "marketplace.listing.list", "Listing", active.id, hash);
      return res.json(updated);
    }
    if (await db.listing.findFirst({ where: { batchId: batch.id, status: "RESERVED" } })) fail(409, "This lot is currently reserved");
    const listing = await db.listing.create({ data: { batchId: batch.id, seller: req.wallet, pricePerKg, status: "ACTIVE", listedTx: hash } });
    await audit(req.wallet, "marketplace.listing.list", "Listing", listing.id, hash);
    res.status(201).json(listing);
  });

  async function listingWithBatch(idValue) {
    const listing = await db.listing.findUnique({ where: { id: idValue } });
    if (!listing) fail(404, "Listing not found");
    const batch = await db.commodityBatch.findUnique({ where: { id: listing.batchId } });
    if (!batch) fail(404, "Lot not found");
    return { listing, batch };
  }

  app.post("/marketplace/listings/:id/reserve", authenticate, async (req, res) => {
    needsMarketplace();
    const idValue = rowId(req.params.id, "listing");
    const hash = transactionHash(req.body?.transactionHash);
    const { listing, batch } = await listingWithBatch(idValue);
    if (listing.reserveTx === hash && listing.status === "RESERVED") return res.json(listing);
    if (listing.status !== "ACTIVE") fail(409, "Listing no longer available");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_RESERVED" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet || event.buyer !== req.wallet) {
      fail(422, "Confirmed reservation must be signed by the buyer for this lot");
    }
    const changed = await db.listing.updateMany({
      where: { id: listing.id, status: "ACTIVE" },
      data: { status: "RESERVED", reservedBy: req.wallet, reservedAt: new Date(), reserveTx: hash },
    });
    if (!changed.count) fail(409, "Listing no longer available");
    await audit(req.wallet, "marketplace.listing.reserve", "Listing", listing.id, hash);
    res.json(await db.listing.findUnique({ where: { id: listing.id } }));
  });

  app.post("/marketplace/listings/:id/cancel", authenticate, async (req, res) => {
    needsMarketplace();
    const idValue = rowId(req.params.id, "listing");
    const hash = transactionHash(req.body?.transactionHash);
    const { listing, batch } = await listingWithBatch(idValue);
    if (listing.seller !== req.wallet) fail(404, "Active listing not found");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_DELISTED" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet) fail(422, "Confirmed delisting must be signed by the seller for this lot");
    const changed = await db.listing.updateMany({ where: { id: listing.id, seller: req.wallet, status: "ACTIVE" }, data: { status: "CANCELLED", cancelTx: hash } });
    if (!changed.count) fail(404, "Active listing not found");
    await audit(req.wallet, "marketplace.listing.cancel", "Listing", listing.id, hash);
    res.json(await db.listing.findUnique({ where: { id: listing.id } }));
  });

  app.post("/marketplace/listings/:id/release", authenticate, async (req, res) => {
    needsMarketplace();
    const idValue = rowId(req.params.id, "listing");
    const hash = transactionHash(req.body?.transactionHash);
    const { listing, batch } = await listingWithBatch(idValue);
    if (listing.status !== "RESERVED") fail(409, "Listing is not reserved");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "RESERVATION_RELEASED" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet) fail(422, "Confirmed release must be signed by the wallet that sent the transaction");
    const changed = await db.listing.updateMany({ where: { id: listing.id, status: "RESERVED" }, data: { status: "ACTIVE", reservedBy: null, reservedAt: null } });
    if (!changed.count) fail(409, "Listing is not reserved");
    await audit(req.wallet, "marketplace.listing.release", "Listing", listing.id, hash);
    res.json(await db.listing.findUnique({ where: { id: listing.id } }));
  });

  app.post("/marketplace/listings/:id/sold", authenticate, async (req, res) => {
    needsMarketplace();
    const idValue = rowId(req.params.id, "listing");
    const hash = transactionHash(req.body?.transactionHash);
    const { listing, batch } = await listingWithBatch(idValue);
    if (listing.status !== "RESERVED") fail(409, "Listing is not reserved");
    const records = await marketplace.lotEventsFromTransaction(hash);
    const event = records.find((record) => record.kind === "LOT_SOLD" && record.batchId === batch.lotRef);
    if (!event || event.sender !== req.wallet) fail(422, "Confirmed sale must be sent by a reserver contract or wallet");
    const changed = await db.listing.updateMany({ where: { id: listing.id, status: "RESERVED" }, data: { status: "SOLD" } });
    if (!changed.count) fail(409, "Listing is not reserved");
    await audit(req.wallet, "marketplace.listing.sold", "Listing", listing.id, hash);
    res.json(await db.listing.findUnique({ where: { id: listing.id } }));
  });

  // ---- Price history and forecast (FR-10) -----------------------------------------------------------

  function priceQuery(query) {
    const rawCrop = query.crop === undefined ? "WHEAT" : query.crop;
    const rawMarket = query.market === undefined ? "Karachi" : query.market;
    return {
      crop: cropName(rawCrop),
      market: text(rawMarket, "Market", 1, 40),
      days: queryInt(query.days, "Days", 7, 730) ?? 180,
    };
  }

  app.get("/prices/history", async (req, res) => {
    const { crop, market, days } = priceQuery(req.query);
    const since = new Date(Date.now() - days * 86400000);
    const rows = await db.priceRecord.findMany({ where: { crop, market, date: { gte: since } }, orderBy: { date: "asc" } });
    res.json({ crop, market, simulated: rows.some((row) => row.simulated), points: rows.map((row) => ({ date: row.date, price: row.price })) });
  });

  app.get("/prices/forecast", async (req, res) => {
    const { crop, market } = priceQuery(req.query);
    const rows = await db.priceRecord.findMany({ where: { crop, market }, orderBy: { date: "desc" }, take: 60 });
    const history = rows.reverse().map((row) => row.price);
    if (history.length < 35) {
      return res.json({ status: "unavailable", message: "At least 35 price points are needed before a forecast can be generated." });
    }
    let response;
    let body;
    try {
      response = await request(priceUrl + "/predict/price", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crop, market, history, horizon_days: 7 }), signal: AbortSignal.timeout(5000) });
      body = await response.json().catch(() => null);
    } catch {
      return res.json({ status: "unavailable", message: "Forecast service unavailable; showing history only." });
    }
    if (!response.ok) {
      return res.json({ status: "unavailable", message: body?.reason || "Forecast service unavailable; showing history only." });
    }
    const valid = body && body.status === "ok" && typeof body.model_version === "string" && Array.isArray(body.predictions)
      && body.predictions.every((point) => typeof point?.date === "string" && [point.price, point.low, point.high].every(Number.isFinite));
    if (!valid) return res.json({ status: "unavailable", message: "Forecast service returned invalid data; showing history only." });
    res.json(body);
  });
}
