require("dotenv").config();
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const prisma = new PrismaClient();
const PASS = "Passw0rd!demo"; // demo only

async function main() {
  const h = await bcrypt.hash(PASS, 10);
  const mk = (email, name, role) => prisma.user.upsert({ where: { email }, update: {}, create: { email, name, role, passwordHash: h, verified: true } });
  const admin = await mk("admin@agrotrust.test", "Admin", "ADMIN");
  const farmer = await mk("farmer@agrotrust.test", "Ali Farmer", "FARMER");
  await mk("buyer@agrotrust.test", "Bilal Wholesale", "BUYER");
  await mk("inspector@agrotrust.test", "Sana Inspector", "INSPECTOR");

  const lots = [["WHT-2026-001", 5000, 2, "Hyderabad"], ["WHT-2026-002", 12000, 1, "Sukkur"], ["WHT-2026-003", 800, 3, "Larkana"]];
  for (const [batchCode, quantityKg, grade, location] of lots) {
    const b = await prisma.commodityBatch.upsert({ where: { batchCode }, update: {}, create: { batchCode, crop: "WHEAT", quantityKg, grade, location, verified: true, farmerId: farmer.id } });
    if (!(await prisma.listing.findFirst({ where: { batchId: b.id } })))
      await prisma.listing.create({ data: { batchId: b.id, sellerId: farmer.id, pricePerKg: 90 + grade * 5 } });
  }

  // SIMULATED wheat prices (PKR/40kg) with yearly seasonality + noise. Replace with real data in ai-ml/price/data.
  const markets = ["Karachi", "Lahore"]; const start = new Date(); start.setDate(start.getDate() - 400);
  for (const market of markets) {
    let p = market === "Karachi" ? 3900 : 3800; const rows = [];
    for (let i = 0; i < 400; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      p += Math.sin((i / 365) * 2 * Math.PI) * 4 + (Math.random() - 0.5) * 30;
      rows.push({ crop: "WHEAT", market, date: new Date(d.toISOString().slice(0, 10)), price: Math.round(p), simulated: true });
    }
    await prisma.priceRecord.createMany({ data: rows, skipDuplicates: true });
  }
  console.log("Seed complete. Demo logins: *@agrotrust.test /", PASS, "(admin, farmer, buyer, inspector)");
}
main().finally(() => prisma.$disconnect());
