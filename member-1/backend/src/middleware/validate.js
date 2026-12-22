module.exports = (schema, where = "body") => (req, res, next) => {
  const r = schema.safeParse(req[where]);
  if (!r.success) return res.status(400).json({ error: "Validation failed", details: r.error.flatten().fieldErrors });
  req[where] = r.data; next();
};
