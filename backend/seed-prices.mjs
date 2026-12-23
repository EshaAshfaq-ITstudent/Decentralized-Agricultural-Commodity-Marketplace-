import { PrismaClient } from "@prisma/client";

// Deterministic, clearly labelled SIMULATED daily price history for the Member 1 price board.
// Run from backend/: node --env-file-if-exists=.env seed-prices.mjs [days]
const days = Math.max(35, Math.min(730, Number(process.argv[2] ?? 180)));
const basePrice = { WHEAT: 245, RICE: 410, MAIZE: 185 };
const marketFactor = { Karachi: 1, Lahore: 0.97, Faisalabad: 0.94 };
const crops = ["WHEAT", "RICE", "MAIZE"];
const markets = ["Karachi", "Lahore", "Faisalabad"];
const db = new PrismaClient();
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
let written = 0, skipped = 0;

try {
  for (const [cropIndex, crop] of crops.entries()) {
    for (const [marketIndex, market] of markets.entries()) {
      const seed = 11 + cropIndex * 17 + marketIndex * 7;
      const base = basePrice[crop] * marketFactor[market];
      for (let offset = days - 1; offset >= 0; offset--) {
        const dayIndex = days - 1 - offset;
        const date = new Date(today.getTime() - offset * 86400000);
        const price = Number((base + Math.sin((dayIndex + seed) / 9) * 8 + Math.sin((dayIndex + seed) / 23) * 5
          + ((seed * 7 + dayIndex) % 5 - 2) * 0.7).toFixed(2));
        const existing = await db.priceRecord.findUnique({ where: { crop_market_date: { crop, market, date } } });
        if (existing) { skipped++; continue; }
        await db.priceRecord.create({ data: { crop, market, date, price, simulated: true } });
        written++;
      }
    }
  }
  console.log(`Price history seeded: ${written} new simulated points, ${skipped} already present (${days} days for ${crops.length * markets.length} crop/market pairs).`);
} finally {
  await db.$disconnect();
}
