import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Wallet, id, keccak256 } from "ethers";
import { createApp } from "./app.mjs";

const buyer = Wallet.createRandom();
const seller = Wallet.createRandom();
const arbitrator = Wallet.createRandom();
const stranger = Wallet.createRandom();
const lower = (wallet) => wallet.address.toLowerCase();

function order(status, overrides = {}) {
  return { id: "1", buyer: lower(buyer), seller: lower(seller), price: "1000000000000000000", lotRef: id("lot"), source: null, sourceId: "0",
    reserve: "500000000000000000", fundingDeadline: 100, deliveryDeadline: 200, acceptanceWindow: 50, acceptanceDeadline: 0, status,
    escrow: "0xEscrow", chainId: 31337, ...overrides };
}

function fakeDb() {
  const rows = { paymentEvent: [], disputeEvidence: [], riskAssessment: [], auditLog: [] };
  let counter = 0;
  const nextId = () => "00000000-0000-4000-8000-" + String(++counter).padStart(12, "0");
  const strip = (row, args) => { if (!args?.omit?.content) return row; const { content: _content, ...rest } = row; return rest; };
  const match = (row, where = {}) => Object.entries(where).every(([key, value]) => row[key] === value);
  return { rows, db: {
    auditLog: { create: async ({ data }) => { rows.auditLog.push({ id: nextId(), createdAt: new Date(), ...data }); }, findMany: async () => [...rows.auditLog].reverse() },
    paymentEvent: {
      createMany: async ({ data, skipDuplicates }) => { for (const item of data) {
        if (rows.paymentEvent.some((row) => row.transactionHash === item.transactionHash && row.logIndex === item.logIndex)) { if (!skipDuplicates) throw new Error("duplicate"); continue; }
        rows.paymentEvent.push({ id: nextId(), ...item }); } },
      findMany: async ({ where }) => rows.paymentEvent.filter((row) => match(row, where)),
    },
    disputeEvidence: {
      findFirst: async ({ where }) => rows.disputeEvidence.find((row) => match(row, where)) ?? null,
      count: async ({ where }) => rows.disputeEvidence.filter((row) => match(row, where)).length,
      create: async ({ data, omit }) => { const row = { id: nextId(), createdAt: new Date(), ...data }; rows.disputeEvidence.push(row); return strip(row, { omit }); },
      findMany: async ({ where, omit }) => rows.disputeEvidence.filter((row) => match(row, where)).map((row) => strip(row, { omit })),
      findUnique: async ({ where }) => rows.disputeEvidence.find((row) => row.id === where.id) ?? null,
    },
    riskAssessment: {
      create: async ({ data }) => { const row = { id: nextId(), review: "PENDING", reviewedBy: null, reviewNote: null, reviewedAt: null, createdAt: new Date(), ...data }; rows.riskAssessment.push(row); return row; },
      findMany: async ({ where }) => rows.riskAssessment.filter((row) => match(row, where)),
      findUnique: async ({ where }) => rows.riskAssessment.find((row) => row.id === where.id) ?? null,
      updateMany: async ({ where, data }) => { const hit = rows.riskAssessment.filter((row) => match(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
    },
  } };
}

async function setup(context, { state, request } = {}) {
  const { db, rows } = fakeDb();
  const current = { order: order("Funded"), events: null, stats: { orders7d: 2, cancelRate: 0.1, total: 5 }, hours: 3, ...state };
  const escrow = {
    order: async (orderId) => orderId === "1" ? current.order : null,
    isArbitrator: async (wallet) => wallet === lower(arbitrator),
    isAdministrator: async () => false,
    eventsFromTransaction: async () => current.events,
    partyStats: async () => current.stats,
    hoursCreateToFund: async () => current.hours,
  };
  const server = createApp({ db, chain: { escrow, isInspector: async () => false, certificate: async () => null }, request: request ?? (async () => { throw new Error("offline"); }) })
    .listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const tokens = {};
  for (const [name, wallet] of Object.entries({ buyer, seller, arbitrator, stranger })) {
    const challenge = await fetch(base + "/auth/challenge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: lower(wallet) }) }).then((r) => r.json());
    const signature = await wallet.signMessage(challenge.message);
    tokens[name] = (await fetch(base + "/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: lower(wallet), signature }) }).then((r) => r.json())).token;
  }
  const call = (path, who, init = {}) => fetch(base + path, { ...init, headers: { ...(who ? { Authorization: "Bearer " + tokens[who] } : {}), ...(init.headers ?? {}) } });
  const json = (path, who, body) => call(path, who, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const upload = (path, who, bytes, type) => call(path, who, { method: "POST", headers: { "Content-Type": type }, body: bytes });
  return { rows, current, call, json, upload };
}

test("escrow routes require a wallet session and are limited to the order's parties and reviewers", async (context) => {
  const t = await setup(context);
  assert.equal((await t.call("/escrow/orders/1")).status, 401);
  for (const who of ["buyer", "seller", "arbitrator"]) assert.equal((await t.call("/escrow/orders/1", who)).status, 200);
  assert.equal((await t.call("/escrow/orders/1", "stranger")).status, 403);
  assert.equal((await t.call("/escrow/orders/9", "buyer")).status, 404);
  assert.equal((await t.call("/escrow/orders/abc", "buyer")).status, 400);
  assert.equal((await (await t.call("/escrow/orders/1", "seller")).json()).role, "seller");
});

test("payment events are recorded once, only for parties, and audited", async (context) => {
  const hash = id("tx");
  const events = [{ chainId: 31337, transactionHash: hash, logIndex: 0, contract: "Escrow", name: "EscrowFunded", orderId: "1", actor: lower(buyer), amount: "1", blockNumber: 5, args: {} }];
  const t = await setup(context, { state: { events } });
  assert.equal((await t.json("/payments/events", "buyer", { transactionHash: "nope" })).status, 400);
  assert.equal((await t.json("/payments/events", "stranger", { transactionHash: hash })).status, 403);
  assert.equal((await t.json("/payments/events", "buyer", { transactionHash: hash })).status, 201);
  assert.equal((await t.json("/payments/events", "seller", { transactionHash: hash })).status, 201);
  assert.equal(t.rows.paymentEvent.length, 1, "same chain log is never stored twice");
  assert.equal(t.rows.auditLog.filter((row) => row.action === "payment-events.recorded").length, 2);
  t.current.events = [];
  assert.equal((await t.json("/payments/events", "buyer", { transactionHash: hash })).status, 404);
  assert.equal((await t.call("/payments/events?orderId=1", "stranger")).status, 403);
  assert.equal((await t.call("/payments/events?orderId=1", "seller").then((r) => r.json())).length, 1);
});

test("invoices exist only for funded orders and match the confirmed on-chain order", async (context) => {
  const t = await setup(context, { state: { order: order("Created") } });
  assert.equal((await t.call("/invoices/1", "buyer")).status, 409);
  t.current.order = order("Cancelled");
  assert.equal((await t.call("/invoices/1", "buyer")).status, 409);
  t.current.order = order("Released");
  assert.equal((await t.call("/invoices/1", "stranger")).status, 403);
  const invoice = await t.call("/invoices/1", "buyer").then((r) => r.json());
  assert.equal(invoice.number, "AGRO-31337-000001");
  assert.equal(invoice.priceEth, "1.0");
  assert.equal(invoice.settlement, "Released to seller");
  assert.equal(invoice.buyer, lower(buyer));
  assert.match(invoice.notice, /no monetary value/);
});

test("evidence upload validates role, state, type, size and duplicates; hash matches the bytes", async (context) => {
  const t = await setup(context);
  const bytes = Buffer.from("proof of damaged delivery");
  assert.equal((await t.upload("/disputes/1/evidence", "stranger", bytes, "image/png")).status, 403);
  assert.equal((await t.upload("/disputes/1/evidence", "arbitrator", bytes, "image/png")).status, 403);
  assert.equal((await t.upload("/disputes/1/evidence", "buyer", bytes, "text/html")).status, 415);
  assert.equal((await t.upload("/disputes/1/evidence", "buyer", Buffer.alloc(0), "image/png")).status, 415);
  assert.equal((await t.upload("/disputes/1/evidence", "buyer", Buffer.alloc(5 * 1024 * 1024 + 1), "image/png")).status, 413);
  const stored = await t.upload("/disputes/1/evidence", "buyer", bytes, "application/pdf");
  assert.equal(stored.status, 201);
  const row = await stored.json();
  assert.equal(row.hash, keccak256(bytes));
  assert.equal("content" in row, false, "file bytes are never in list responses");
  assert.equal((await t.upload("/disputes/1/evidence", "buyer", bytes, "application/pdf")).status, 409);
  t.current.order = order("Released");
  assert.equal((await t.upload("/disputes/1/evidence", "seller", Buffer.from("late"), "image/png")).status, 409);
});

test("evidence files are served to parties and reviewers only and tampering is detected", async (context) => {
  const t = await setup(context);
  const bytes = Buffer.from("evidence-bytes");
  const row = await t.upload("/disputes/1/evidence", "buyer", bytes, "image/png").then((r) => r.json());
  assert.equal((await t.call("/disputes/1/evidence", "stranger")).status, 403);
  assert.equal((await t.call("/disputes/1/evidence", "arbitrator").then((r) => r.json())).length, 1);
  assert.equal((await t.call("/disputes/evidence/" + row.id + "/file", "stranger")).status, 403);
  assert.equal((await t.call("/disputes/evidence/not-a-uuid/file", "buyer")).status, 400);
  const file = await t.call("/disputes/evidence/" + row.id + "/file", "arbitrator");
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("x-evidence-hash"), keccak256(bytes));
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  t.rows.disputeEvidence[0].content = Buffer.from("tampered");
  assert.equal((await t.call("/disputes/evidence/" + row.id + "/file", "buyer")).status, 409);
});

test("risk assessment is reviewer-only, builds features from chain data and survives an unavailable model", async (context) => {
  let sent;
  const request = async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ status: "ok", risk_score: 81.5, flagged: true, model_version: "v1", reason_indicators: ["party_orders_7d unusual (high, 4.0 std dev from normal)"] }) }; };
  const t = await setup(context, { request });
  assert.equal((await t.json("/risk/assess", "buyer", { orderId: "1" })).status, 403);
  assert.equal((await t.json("/risk/assess", "arbitrator", { orderId: "nope" })).status, 400);
  const created = await t.json("/risk/assess", "arbitrator", { orderId: "1" });
  assert.equal(created.status, 201);
  assert.deepEqual(sent, { order_id: "1", order_value_eth: 1, price_vs_reserve_pct: 100, party_cancel_rate: 0.1, party_orders_7d: 2, hours_create_to_fund: 3 });
  const body = await created.json();
  assert.equal(body.riskScore, 81.5);
  assert.equal(body.review, "PENDING");
  assert.equal(t.rows.auditLog.at(-1).action, "risk.assessed");
});

test("an unavailable risk model is recorded as unavailable and never blocks the request", async (context) => {
  const t = await setup(context);
  const created = await t.json("/risk/assess", "arbitrator", { orderId: "1" });
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.status, "unavailable");
  assert.equal(body.riskScore, null);
});

test("reviews keep the original assessment, need a note, and can happen only once", async (context) => {
  const request = async () => ({ ok: true, json: async () => ({ status: "ok", risk_score: 40, flagged: false, model_version: "v1", reason_indicators: [] }) });
  const t = await setup(context, { request });
  const assessment = await t.json("/risk/assess", "arbitrator", { orderId: "1" }).then((r) => r.json());
  const path = "/risk/assessments/" + assessment.id + "/review";
  assert.equal((await t.json(path, "buyer", { decision: "CLEARED", note: "ok" })).status, 403);
  assert.equal((await t.json(path, "arbitrator", { decision: "MAYBE", note: "ok" })).status, 400);
  assert.equal((await t.json(path, "arbitrator", { decision: "CLEARED", note: " " })).status, 400);
  assert.equal((await t.json("/risk/assessments/00000000-0000-4000-8000-0000000000ff/review", "arbitrator", { decision: "CLEARED", note: "x" })).status, 404);
  const reviewed = await t.json(path, "arbitrator", { decision: "ESCALATED", note: "unusual burst of orders" });
  assert.equal(reviewed.status, 200);
  const body = await reviewed.json();
  assert.equal(body.review, "ESCALATED");
  assert.equal(body.riskScore, 40, "original score untouched");
  assert.equal((await t.json(path, "arbitrator", { decision: "CLEARED", note: "changed my mind" })).status, 409);
  assert.equal((await t.call("/risk/assessments?review=ESCALATED", "arbitrator").then((r) => r.json())).length, 1);
  assert.equal((await t.call("/risk/assessments", "seller")).status, 403);
});

test("audit log is reviewer-only", async (context) => {
  const t = await setup(context);
  assert.equal((await t.call("/audit", "seller")).status, 403);
  assert.equal((await t.call("/audit", "arbitrator")).status, 200);
});

test("routes report 503 when escrow contracts are not deployed", async (context) => {
  const { db } = fakeDb();
  const server = createApp({ db, chain: { escrow: null, isInspector: async () => false, certificate: async () => null } }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const challenge = await fetch(base + "/auth/challenge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: lower(buyer) }) }).then((r) => r.json());
  const token = (await fetch(base + "/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: lower(buyer), signature: await buyer.signMessage(challenge.message) }) }).then((r) => r.json())).token;
  assert.equal((await fetch(base + "/escrow/orders/1", { headers: { Authorization: "Bearer " + token } })).status, 503);
});
