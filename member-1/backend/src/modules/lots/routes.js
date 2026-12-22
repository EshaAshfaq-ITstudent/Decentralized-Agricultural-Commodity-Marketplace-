const router = require("express").Router();
const { z } = require("zod");
const prisma = require("../../shared/db");
const audit = require("../../shared/audit");
const validate = require("../../middleware/validate");
const { requireAuth, requireRole } = require("../../middleware/auth");

const lotSchema = z.object({
  batchCode: z.string().min(3).max(40),
  crop: z.enum(["WHEAT", "RICE", "MAIZE"]),
  quantityKg: z.number().int().positive().max(1_000_000), // integer base units only
  grade: z.number().int().min(1).max(5),
  location: z.string().min(2),
});

router.post("/", requireAuth, requireRole("FARMER"), validate(lotSchema), async (req, res) => {
  if (await prisma.commodityBatch.findUnique({ where: { batchCode: req.body.batchCode } }))
    return res.status(409).json({ error: "Duplicate batch ID" });
  const lot = await prisma.commodityBatch.create({ data: { ...req.body, farmerId: req.user.id } });
  await audit(req.user.id, "CREATE_LOT", "CommodityBatch", lot.id);
  res.status(201).json(lot);
});

router.get("/mine", requireAuth, requireRole("FARMER"), async (req, res) => {
  res.json(await prisma.commodityBatch.findMany({ where: { farmerId: req.user.id }, include: { listings: true }, orderBy: { id: "desc" } }));
});

router.put("/:id", requireAuth, requireRole("FARMER"), validate(lotSchema.partial()), async (req, res) => {
  const lot = await prisma.commodityBatch.findUnique({ where: { id: Number(req.params.id) } });
  if (!lot || lot.farmerId !== req.user.id) return res.status(404).json({ error: "Lot not found" });
  if (lot.verified) return res.status(409).json({ error: "Verified lots cannot be edited" });
  res.json(await prisma.commodityBatch.update({ where: { id: lot.id }, data: req.body }));
});

// Inspector approval hook (Member 2 owns the full inspection flow; this just flips the flag).
router.patch("/:id/verify", requireAuth, requireRole("INSPECTOR", "ADMIN"), async (req, res) => {
  const lot = await prisma.commodityBatch.update({ where: { id: Number(req.params.id) }, data: { verified: true } });
  await audit(req.user.id, "VERIFY_LOT", "CommodityBatch", lot.id);
  res.json(lot);
});
module.exports = router;
