const router = require("express").Router();
const { z } = require("zod");
const prisma = require("../../shared/db");
const validate = require("../../middleware/validate");

const q = z.object({ crop: z.string().default("WHEAT"), market: z.string().default("Karachi"), days: z.coerce.number().int().min(7).max(730).default(180) });

// FR-10: price history
router.get("/history", validate(q, "query"), async (req, res) => {
  const { crop, market, days } = req.query;
  const since = new Date(Date.now() - days * 86400000);
  const rows = await prisma.priceRecord.findMany({ where: { crop, market, date: { gte: since } }, orderBy: { date: "asc" } });
  res.json({ crop, market, simulated: rows.some((r) => r.simulated), points: rows.map((r) => ({ date: r.date, price: r.price })) });
});

// FR-10: ML forecast with model version + uncertainty. Core workflow keeps running when ML is down (spec 9.3).
router.get("/forecast", validate(q, "query"), async (req, res) => {
  const { crop, market } = req.query;
  const rows = await prisma.priceRecord.findMany({ where: { crop, market }, orderBy: { date: "desc" }, take: 60 });
  const history = rows.reverse().map((r) => r.price);
  try {
    const r = await fetch(`${process.env.ML_URL || "http://localhost:8000"}/predict/price`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ crop, market, history, horizon_days: 7 }), signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error("ml " + r.status);
    res.json(await r.json());
  } catch {
    res.status(200).json({ status: "unavailable", message: "Forecast service unavailable; showing history only." });
  }
});
module.exports = router;
