const router = require("express").Router();
const { z } = require("zod");
const prisma = require("../../shared/db");
const audit = require("../../shared/audit");
const validate = require("../../middleware/validate");
const { requireAuth, requireRole } = require("../../middleware/auth");

const createSchema = z.object({ batchId: z.number().int().positive(), pricePerKg: z.number().int().positive() });
const querySchema = z.object({
  crop: z.enum(["WHEAT", "RICE", "MAIZE"]).optional(),
  grade: z.coerce.number().int().min(1).max(5).optional(),
  location: z.string().optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});

// FR-02: only verified lots can be listed.
router.post("/", requireAuth, requireRole("FARMER"), validate(createSchema), async (req, res) => {
  const lot = await prisma.commodityBatch.findUnique({ where: { id: req.body.batchId } });
  if (!lot || lot.farmerId !== req.user.id) return res.status(404).json({ error: "Lot not found" });
  if (!lot.verified) return res.status(409).json({ error: "Lot must be verified by an inspector before listing" });
  if (await prisma.listing.findFirst({ where: { batchId: lot.id, status: { in: ["ACTIVE", "RESERVED"] } } }))
    return res.status(409).json({ error: "Lot already has an active listing" });
  const listing = await prisma.listing.create({ data: { batchId: lot.id, sellerId: req.user.id, pricePerKg: req.body.pricePerKg } });
  await audit(req.user.id, "CREATE_LISTING", "Listing", listing.id);
  res.status(201).json(listing);
});

// FR-03: search + filter. Results always match the selected filters.
router.get("/", validate(querySchema, "query"), async (req, res) => {
  const { crop, grade, location, minPrice, maxPrice, page, pageSize } = req.query;
  const where = {
    status: "ACTIVE",
    ...(minPrice !== undefined || maxPrice !== undefined ? { pricePerKg: { gte: minPrice, lte: maxPrice } } : {}),
    batch: { ...(crop && { crop }), ...(grade && { grade }), ...(location && { location: { contains: location, mode: "insensitive" } }) },
  };
  const [total, items] = await Promise.all([
    prisma.listing.count({ where }),
    prisma.listing.findMany({ where, include: { batch: true, seller: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  res.json({ total, page, pageSize, items });
});

// FR-04: atomic reservation. updateMany with status guard => two concurrent buyers cannot both win.
router.post("/:id/reserve", requireAuth, requireRole("BUYER"), async (req, res) => {
  const id = Number(req.params.id);
  const r = await prisma.listing.updateMany({
    where: { id, status: "ACTIVE" },
    data: { status: "RESERVED", reservedById: req.user.id, reservedAt: new Date() },
  });
  if (r.count === 0) return res.status(409).json({ error: "Listing no longer available" });
  await audit(req.user.id, "RESERVE_LISTING", "Listing", id);
  res.json({ reserved: id });
});

router.delete("/:id", requireAuth, requireRole("FARMER"), async (req, res) => {
  const r = await prisma.listing.updateMany({ where: { id: Number(req.params.id), sellerId: req.user.id, status: "ACTIVE" }, data: { status: "CANCELLED" } });
  if (r.count === 0) return res.status(404).json({ error: "Active listing not found" });
  res.status(204).end();
});
module.exports = router;
