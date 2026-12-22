const jwt = require("jsonwebtoken");

function requireAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing token" });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: "Invalid or expired token" }); }
}

// RBAC (NFR-01): unauthorized role actions are rejected. Unverified users cannot act at all.
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Unauthenticated" });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Role not permitted" });
  if (!req.user.verified && req.user.role !== "ADMIN") return res.status(403).json({ error: "Account not verified by admin" });
  next();
};
module.exports = { requireAuth, requireRole };
