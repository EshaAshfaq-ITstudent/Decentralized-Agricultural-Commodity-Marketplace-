import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { Wallet, id, keccak256 } from "ethers";
import { createApp } from "./app.mjs";
import { fakeDb } from "./test-support/fake-db.mjs";
import { describeEvent, SHIPMENT_STATUS } from "./supply-chain.mjs";

const LOT = id("lot-1");
const ORDER = id("order-1");
const TX_CREATE = id("tx-create");
const TX_COLLECT = id("tx-collect");
const TX_MINT = id("tx-mint");
const pdf = Buffer.from("%PDF-1.7 proof of delivery bytes");

async function setup(context, overrides = {}) {
  const manager = Wallet.createRandom(), farmer = Wallet.createRandom(), carrier = Wallet.createRandom(), buyer = Wallet.createRandom(), stranger = Wallet.createRandom();
  const roles = { manager: manager.address.toLowerCase() };
  const state = {
    receipts: new Map(), shipment: null, proofHash: null, lotReceipt: "0", predict: null,
    history: [],
    events: new Map([[TX_CREATE, [{ kind: "SHIPMENT_CREATED", chainId: "1", actor: roles.manager, counterparty: carrier.address.toLowerCase(), ref: ORDER, logIndex: 0, timestamp: 1000 },
      { kind: "CHECKPOINT", detail: "ASSIGNED", chainId: "1", actor: roles.manager, ref: null, logIndex: 1, timestamp: 1000 }]],
      [TX_COLLECT, [{ kind: "CHECKPOINT", detail: "COLLECTED", chainId: "1", actor: carrier.address.toLowerCase(), ref: id("e"), logIndex: 0, timestamp: 1100 }]]]),
  };
  state.shipment = { id: "1", orderRef: ORDER, lotRef: LOT, receiptId: "1", buyer: buyer.address.toLowerCase(), carrier: carrier.address.toLowerCase(),
    custodian: null, pendingCustodian: null, status: "ASSIGNED", proofHash: null };
  const supply = {
    isManager: async (w) => w.toLowerCase() === roles.manager,
    receipt: async (rid) => state.receipts.get(String(rid)) ?? null,
    receiptOfLot: async () => state.lotReceipt,
    receiptFromTransaction: async (hash) => hash === TX_MINT ? state.receipts.get("1") ?? null : null,
    shipment: async () => state.shipment,
    shipmentEventsFromTransaction: async (hash) => {
      const records = state.events.get(hash) ?? [];
      for (const record of records) state.history.push({ ...record, transactionHash: hash });
      return records;
    },
    shipmentHistory: async (shipmentId) => state.history.filter((record) => record.chainId === String(shipmentId)),
  };
  const chain = { isInspector: async () => false, certificate: async () => ({ id: "5", valid: true, revoked: false, issuedAt: 1, expiresAt: 9e9, reportHash: id("report"), registry: "0xabc", chainId: 31337, issuer: "0xsecret" }) };
  const { db, t } = fakeDb();
  const request = overrides.request ?? (async () => { throw new Error("offline"); });
  const server = createApp({ db, chain, supply, request }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, { token, method = "GET", body, mime = "application/json" } = {}) => fetch(base + path, {
    method, headers: { ...(token && { authorization: "Bearer " + token }), ...(body !== undefined && { "content-type": mime }) },
    body: body === undefined ? undefined : mime === "application/json" ? JSON.stringify(body) : body });
  async function login(wallet) {
    const { message } = await call("/auth/challenge", { method: "POST", body: { wallet: wallet.address } }).then((r) => r.json());
    const { token } = await call("/auth/session", { method: "POST", body: { wallet: wallet.address, signature: await wallet.signMessage(message) } }).then((r) => r.json());
    return token;
  }
  const tokens = Object.fromEntries(await Promise.all(Object.entries({ manager, farmer, carrier, buyer, stranger }).map(async ([k, w]) => [k, await login(w)])));
  return { call, tokens, state, t, wallets: { manager, farmer, carrier, buyer, stranger } };
}

test("only warehouse managers deposit stock; duplicates and bad quantities are rejected", async (context) => {
  const { call, tokens, wallets } = await setup(context);
  const body = { lotRef: LOT, commodity: "Punjab bread wheat", location: "Karachi warehouse 7", depositor: wallets.farmer.address, quantityKg: 2400 };
  assert.equal((await call("/inventory/deposits", { token: tokens.farmer, method: "POST", body })).status, 403);
  assert.equal((await call("/inventory/deposits", { method: "POST", body })).status, 401);
  for (const bad of [{ quantityKg: 0 }, { quantityKg: 1.5 }, { quantityKg: "9" }, { lotRef: "0x" + "0".repeat(64) }, { commodity: "" }]) {
    assert.equal((await call("/inventory/deposits", { token: tokens.manager, method: "POST", body: { ...body, ...bad } })).status, 400);
  }
  const ok = await call("/inventory/deposits", { token: tokens.manager, method: "POST", body });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).availableKg, 2400);
  assert.equal((await call("/inventory/deposits", { token: tokens.manager, method: "POST", body })).status, 409);
  // The depositor sees their own stock; strangers see none.
  assert.equal((await call("/inventory", { token: tokens.farmer }).then((r) => r.json())).length, 1);
  assert.equal((await call("/inventory", { token: tokens.stranger }).then((r) => r.json())).length, 0);
});

test("withdrawals never exceed stock and the ledger always reconciles", async (context) => {
  const { call, tokens, wallets, state } = await setup(context);
  const body = { lotRef: LOT, commodity: "Wheat", location: "WH7", depositor: wallets.farmer.address, quantityKg: 1000 };
  const lot = await call("/inventory/deposits", { token: tokens.manager, method: "POST", body }).then((r) => r.json());
  const withdraw = (quantityKg, token = tokens.manager, idempotencyKey = `withdraw-${quantityKg}-${randomUUID()}`) => call(`/inventory/${lot.id}/withdrawals`, { token, method: "POST", body: { quantityKg, idempotencyKey } });
  assert.equal((await withdraw(300, tokens.farmer)).status, 403);
  assert.equal((await withdraw(1001)).status, 409);
  assert.equal((await withdraw(300)).status, 200);
  const retryKey = "withdraw-retry-test";
  assert.equal((await call(`/inventory/${lot.id}/withdrawals`, { token: tokens.manager, method: "POST", body: { quantityKg: 25, idempotencyKey: retryKey } })).status, 200);
  assert.equal((await call(`/inventory/${lot.id}/withdrawals`, { token: tokens.manager, method: "POST", body: { quantityKg: 25, idempotencyKey: retryKey } })).status, 200);
  assert.equal((await call(`/inventory/${lot.id}/ledger`, { token: tokens.farmer }).then((r) => r.json())).movements.length, 3);
  assert.equal((await withdraw(675)).status, 200);
  assert.equal((await withdraw(1)).status, 409);
  const ledger = await call(`/inventory/${lot.id}/ledger`, { token: tokens.farmer }).then((r) => r.json());
  assert.equal(ledger.balanceKg, 0);
  assert.equal(ledger.reconciled, true);
  assert.equal(ledger.movements.length, 4);
  assert.equal((await call(`/inventory/${lot.id}/ledger`, { token: tokens.stranger })).status, 404);

  // A receipted lot cannot be released until its receipt is redeemed.
  const other = await call("/inventory/deposits", { token: tokens.manager, method: "POST", body: { ...body, lotRef: id("lot-2"), quantityKg: 50 } }).then((r) => r.json());
  state.receipts.set("1", { id: "1", lotRef: id("lot-2"), quantityKg: 50, certificateId: "5", status: "ACTIVE", orderRef: "0x" + "0".repeat(64), issuedAt: 1 });
  const linked = await call(`/inventory/${other.id}/receipt`, { token: tokens.manager, method: "POST", body: { transactionHash: TX_MINT } });
  assert.equal(linked.status, 200);
  assert.equal((await call(`/inventory/${other.id}/receipt`, { token: tokens.manager, method: "POST", body: { transactionHash: TX_MINT } })).status, 409);
  assert.equal((await call(`/inventory/${other.id}/withdrawals`, { token: tokens.manager, method: "POST", body: { quantityKg: 10, idempotencyKey: randomUUID() } })).status, 409);
  state.receipts.get("1").status = "REDEEMED";
  assert.equal((await call(`/inventory/${other.id}/withdrawals`, { token: tokens.manager, method: "POST", body: { quantityKg: 10, idempotencyKey: randomUUID() } })).status, 200);
});

test("a receipt that does not match the lot or quantity is refused", async (context) => {
  const { call, tokens, wallets, state } = await setup(context);
  const lot = await call("/inventory/deposits", { token: tokens.manager, method: "POST", body: { lotRef: LOT, commodity: "Wheat", location: "WH7", depositor: wallets.farmer.address, quantityKg: 100 } }).then((r) => r.json());
  state.receipts.set("1", { id: "1", lotRef: LOT, quantityKg: 999, certificateId: "5", status: "ACTIVE" });
  assert.equal((await call(`/inventory/${lot.id}/receipt`, { token: tokens.manager, method: "POST", body: { transactionHash: TX_MINT } })).status, 422);
  assert.equal((await call(`/inventory/${lot.id}/receipt`, { token: tokens.manager, method: "POST", body: { transactionHash: id("unknown") } })).status, 422);
});

test("shipment recording and syncing are idempotent and access is limited to parties", async (context) => {
  const { call, tokens, state, t } = await setup(context);
  const sync = (token, hash) => call(`/shipments/${shipmentId}/sync`, { token, method: "POST", body: { transactionHash: hash } });
  assert.equal((await call("/shipments", { token: tokens.carrier, method: "POST", body: { transactionHash: TX_CREATE } })).status, 403);
  assert.equal((await call("/shipments", { token: tokens.manager, method: "POST", body: { transactionHash: id("nothing") } })).status, 422);
  const created = await call("/shipments", { token: tokens.manager, method: "POST", body: { transactionHash: TX_CREATE } });
  assert.equal(created.status, 201);
  const shipment = await created.json();
  const shipmentId = shipment.id;
  assert.equal(shipment.events.length, 2);
  const again = await call("/shipments", { token: tokens.manager, method: "POST", body: { transactionHash: TX_CREATE } });
  assert.equal(again.status, 200);
  assert.equal(t.ships.length, 1);

  assert.equal((await call(`/shipments/${shipmentId}`, { token: tokens.stranger })).status, 404);
  assert.equal((await call(`/shipments/${shipmentId}`, { token: tokens.buyer })).status, 200);
  assert.equal((await sync(tokens.stranger, TX_COLLECT)).status, 404);
  assert.equal((await sync(tokens.carrier, id("nope"))).status, 422);

  state.shipment = { ...state.shipment, status: "COLLECTED", custodian: state.shipment.carrier };
  const first = await sync(tokens.carrier, TX_COLLECT);
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.status, "COLLECTED");
  assert.equal(body.events.length, 3);
  await sync(tokens.carrier, TX_COLLECT);
  await sync(tokens.buyer, TX_COLLECT);
  assert.equal(t.events.length, 3, "repeating the same confirmed transaction never duplicates events");
  assert.equal((await call("/shipments", { token: tokens.stranger }).then((r) => r.json())).length, 0);
  assert.equal((await call("/shipments", { token: tokens.carrier }).then((r) => r.json())).length, 1);
});

test("shipment history excludes events from a previous local-chain run", async (context) => {
  const { call, tokens, t, wallets } = await setup(context);
  const shipment = await call("/shipments", {
    token: tokens.manager,
    method: "POST",
    body: { transactionHash: TX_CREATE },
  }).then((r) => r.json());

  t.events.splice(0, t.events.length);
  t.events.push({
    id: "stale-event",
    shipmentId: shipment.id,
    kind: "CHECKPOINT",
    detail: "ACCEPTED",
    actor: wallets.buyer.address.toLowerCase(),
    counterparty: null,
    ref: null,
    transactionHash: id("previous-chain-accepted"),
    logIndex: 0,
    createdAt: new Date(),
  });

  const response = await call(`/shipments/${shipment.id}`, { token: tokens.manager });
  const current = await response.json();
  assert.equal(response.status, 200);
  assert.equal(current.status, "ASSIGNED");
  assert.deepEqual(current.events.map((event) => event.detail), [null, "ASSIGNED"]);
  assert.equal(t.events.length, 3, "filtering history does not delete database records");
});

test("pending custodian can list and view a shipment before accepting custody", async (context) => {
  const { call, tokens, state, wallets } = await setup(context);

  const created = await call("/shipments", {
    token: tokens.manager,
    method: "POST",
    body: { transactionHash: TX_CREATE },
  });

  assert.equal(created.status, 201);
  const shipmentId = (await created.json()).id;

  // Simulate a proposed handover to the receiving carrier.
  state.shipment = {
    ...state.shipment,
    status: "IN_TRANSIT",
    custodian: wallets.carrier.address.toLowerCase(),
    pendingCustodian: wallets.farmer.address.toLowerCase(),
  };

  const receivingCarrierList = await call("/shipments", {
    token: tokens.farmer,
  });

  assert.equal(receivingCarrierList.status, 200);
  assert.equal((await receivingCarrierList.json()).length, 1);

  const receivingCarrierDetail = await call(`/shipments/${shipmentId}`, {
    token: tokens.farmer,
  });

  assert.equal(receivingCarrierDetail.status, 200);

  // An unrelated wallet must still be denied.
  assert.equal(
    (await call(`/shipments/${shipmentId}`, { token: tokens.stranger })).status,
    404,
  );
});

test("proof of delivery: type checks, party rules and tamper detection", async (context) => {
  const { call, tokens, state, t } = await setup(context);
  const { id: shipmentId } = await call("/shipments", { token: tokens.manager, method: "POST", body: { transactionHash: TX_CREATE } }).then((r) => r.json());
  const upload = (token, bytes = pdf, mime = "application/pdf") => call(`/shipments/${shipmentId}/proof`, { token, method: "PUT", body: bytes, mime });

  assert.equal((await upload(tokens.carrier)).status, 409, "cannot upload before collection");
  state.shipment = { ...state.shipment, status: "IN_TRANSIT", custodian: state.shipment.carrier };
  await call(`/shipments/${shipmentId}/sync`, { token: tokens.carrier, method: "POST", body: { transactionHash: TX_COLLECT } });
  assert.equal((await upload(tokens.buyer)).status, 403);
  assert.equal((await upload(tokens.stranger)).status, 404);
  assert.equal((await upload(tokens.carrier, Buffer.from("<script>alert(1)</script>"), "application/pdf")).status, 415);
  assert.equal((await upload(tokens.carrier, pdf, "text/html")).status, 415);
  const saved = await upload(tokens.carrier);
  assert.equal(saved.status, 201);
  const { hash } = await saved.json();
  assert.equal(hash, keccak256(pdf));
  assert.equal((await upload(tokens.carrier)).status, 201, "same file again is harmless");
  assert.equal(t.evidence.length, 1);

  const verify = () => call(`/shipments/${shipmentId}/proof/verify`, { token: tokens.buyer }).then((r) => r.json());
  assert.equal((await verify()).submitted, false);
  state.shipment = { ...state.shipment, status: "DELIVERED", proofHash: hash };
  const intact = await verify();
  assert.equal(intact.intact, true);
  assert.equal(intact.tampered, false);
  const download = await call(`/shipments/${shipmentId}/proof`, { token: tokens.buyer });
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);

  t.evidence[0].bytes = Buffer.from("%PDF-1.7 EDITED after submission");
  const tampered = await verify();
  assert.equal(tampered.tampered, true);
  assert.equal(tampered.intact, false);
  assert.notEqual(tampered.recomputedHash, tampered.onChainHash);
});

test("public QR passport reveals history but never wallets, locations, quantities or files", async (context) => {
  const { call, tokens, wallets, state } = await setup(context);
  assert.equal((await call("/passport/not-a-hash")).status, 400);
  assert.equal((await call("/passport/" + LOT)).status, 404);
  await call("/inventory/deposits", { token: tokens.manager, method: "POST", body: { lotRef: LOT, commodity: "Punjab bread wheat", location: "Secret yard 12", depositor: wallets.farmer.address, quantityKg: 2400 } });
  state.lotReceipt = "1";
  state.receipts.set("1", { id: "1", lotRef: LOT, quantityKg: 2400, certificateId: "5", status: "ACTIVE", holder: wallets.farmer.address.toLowerCase() });
  await call("/shipments", { token: tokens.manager, method: "POST", body: { transactionHash: TX_CREATE } });
  const response = await call("/passport/" + LOT);
  assert.equal(response.status, 200);
  const raw = await response.text();
  const passport = JSON.parse(raw);
  assert.equal(passport.verification.certificateValid, true);
  assert.equal(passport.receipt.status, "ACTIVE");
  assert.equal(passport.custody.length, 2);
  for (const secret of ["Secret yard", "2400", "0xsecret", wallets.farmer.address.toLowerCase(), wallets.buyer.address.toLowerCase(), wallets.carrier.address.toLowerCase()]) {
    assert.ok(!raw.toLowerCase().includes(secret.toLowerCase()), "leaked " + secret);
  }
});

test("delivery prediction proxy reports unavailable instead of inventing a result", async (context) => {
  const down = await setup(context);
  assert.equal((await down.call("/predict/delivery", { method: "POST", body: {} })).status, 401);
  const unavailable = await down.call("/predict/delivery", { token: down.tokens.buyer, method: "POST", body: { distance_km: 100 } });
  assert.equal(unavailable.status, 503);

  const good = { delay_probability: 0.42, model_version: "v1", risk_level: "medium" };
  const up = await setup(context, { request: async () => ({ ok: true, status: 200, json: async () => good }) });
  const answer = await up.call("/predict/delivery", { token: up.tokens.buyer, method: "POST", body: { distance_km: 100 } });
  assert.deepEqual(await answer.json(), good);

  const invalid = await setup(context, { request: async () => ({ ok: true, status: 200, json: async () => ({ nonsense: true }) }) });
  assert.equal((await invalid.call("/predict/delivery", { token: invalid.tokens.buyer, method: "POST", body: {} })).status, 502);
  const rejected = await setup(context, { request: async () => ({ ok: false, status: 422, json: async () => ({ detail: [] }) }) });
  assert.equal((await rejected.call("/predict/delivery", { token: rejected.tokens.buyer, method: "POST", body: {} })).status, 400);
});

test("event descriptions map contract logs to neutral custody records", () => {
  const zero = "0x" + "0".repeat(40);
  const a = "0x00000000000000000000000000000000000000aa", b = "0x00000000000000000000000000000000000000bb";
  assert.deepEqual(describeEvent({ name: "CheckpointRecorded", args: { id: 3n, status: 3n, by: a, checkpointRef: id("c") } }, a),
    { chainId: "3", kind: "CHECKPOINT", detail: SHIPMENT_STATUS[3], actor: a, ref: id("c") });
  const collected = describeEvent({ name: "CustodyTransferred", args: { id: 3n, from: zero, to: b, evidenceHash: id("e") } }, a);
  assert.equal(collected.actor, b);
  assert.equal(collected.counterparty, null);
  assert.equal(describeEvent({ name: "Unknown", args: { id: 1n } }, a), null);
});
