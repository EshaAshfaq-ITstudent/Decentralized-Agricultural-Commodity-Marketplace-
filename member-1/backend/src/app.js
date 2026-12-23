require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "100kb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 300 }));

app.get("/health", (_req, res) => res.json({ ok: true }));
app.use("/auth", require("./modules/auth/routes"));
app.use("/lots", require("./modules/lots/routes"));
app.use("/listings", require("./modules/listings/routes"));
app.use("/prices", require("./modules/prices/routes"));

app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: "Internal server error" }); });
module.exports = app;
