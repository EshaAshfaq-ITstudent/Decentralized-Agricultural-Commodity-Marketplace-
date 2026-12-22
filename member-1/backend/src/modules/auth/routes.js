const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { ethers } = require("ethers");
const { z } = require("zod");
const prisma = require("../../shared/db");
const audit = require("../../shared/audit");
const validate = require("../../middleware/validate");
const { requireAuth, requireRole } = require("../../middleware/auth");

const registerSchema = z.object({
  email: z.string().email(), name: z.string().min(2),
  password: z.string().min(8), role: z.enum(["FARMER", "BUYER", "INSPECTOR", "WAREHOUSE", "CARRIER"]), // ADMIN cannot self-register
});
const sign = (u) => jwt.sign({ id: u.id, role: u.role, verified: u.verified }, process.env.JWT_SECRET, { expiresIn: "8h" });
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, verified: u.verified });

router.post("/register", validate(registerSchema), async (req, res) => {
  const { email, name, password, role } = req.body;
  if (await prisma.user.findUnique({ where: { email } })) return res.status(409).json({ error: "Email already registered" });
  const user = await prisma.user.create({ data: { email, name, role, passwordHash: await bcrypt.hash(password, 10) } });
  await audit(user.id, "REGISTER", "User", user.id);
  res.status(201).json({ token: sign(user), user: publicUser(user) });
});

router.post("/login", validate(z.object({ email: z.string().email(), password: z.string() })), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { email: req.body.email } });
  if (!user || !(await bcrypt.compare(req.body.password, user.passwordHash))) return res.status(401).json({ error: "Invalid credentials" });
  res.json({ token: sign(user), user: publicUser(user) });
});

router.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { wallets: true } });
  res.json({ ...publicUser(user), wallets: user.wallets.map((w) => w.address) });
});

// Wallet linking by signature - no private keys are ever collected (FR-12).
router.post("/wallet/nonce", requireAuth, validate(z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) })), async (req, res) => {
  const address = req.body.address.toLowerCase();
  const nonce = crypto.randomBytes(16).toString("hex");
  const w = await prisma.wallet.findUnique({ where: { address } });
  if (w && w.userId !== req.user.id && w.linkedAt) return res.status(409).json({ error: "Wallet already linked to another user" });
  await prisma.wallet.upsert({ where: { address }, update: { nonce, userId: req.user.id }, create: { address, nonce, userId: req.user.id } });
  res.json({ message: `Link wallet to AgroTrust account ${req.user.id}. Nonce: ${nonce}` });
});

router.post("/wallet/link", requireAuth, validate(z.object({ address: z.string(), signature: z.string() })), async (req, res) => {
  const address = req.body.address.toLowerCase();
  const w = await prisma.wallet.findUnique({ where: { address } });
  if (!w || w.userId !== req.user.id) return res.status(400).json({ error: "Request a nonce first" });
  const message = `Link wallet to AgroTrust account ${req.user.id}. Nonce: ${w.nonce}`;
  let recovered;
  try { recovered = ethers.verifyMessage(message, req.body.signature).toLowerCase(); } catch { return res.status(400).json({ error: "Bad signature" }); }
  if (recovered !== address) return res.status(401).json({ error: "Signature does not match wallet" });
  await prisma.wallet.update({ where: { address }, data: { linkedAt: new Date(), nonce: crypto.randomBytes(16).toString("hex") } }); // nonce burned: no replay
  await audit(req.user.id, "WALLET_LINK", "Wallet", address);
  res.json({ linked: address });
});

// Admin approves roles (FR-41). On-chain verifyParticipant is called from the admin UI with the admin wallet.
router.patch("/users/:id/verify", requireAuth, requireRole("ADMIN"), async (req, res) => {
  const user = await prisma.user.update({ where: { id: Number(req.params.id) }, data: { verified: true } });
  await audit(req.user.id, "VERIFY_USER", "User", user.id);
  res.json(publicUser(user));
});

module.exports = router;
