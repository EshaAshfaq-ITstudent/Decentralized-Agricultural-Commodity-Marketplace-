import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Wallet, id } from "ethers";
import { createApp } from "./app.mjs";
import { fakeDb } from "./test-support/fake-db.mjs";
import { describeMarketplaceEvent } from "./marketplace-chain.mjs";

const ZERO = "0x" + "0".repeat(64);
const lotRef = (label) => id("member1/" + label);
const tx = (label) => id("member1-tx/" + label);

async function setup(context, overrides = {}) {
  const admin = Wallet.createRandom(), farmer = Wallet.createRandom(), buyer = Wallet.createRandom(),
    inspector = Wallet.createRandom(), stranger = Wallet.createRandom();
  const address = (w) => w.address.toLowerCase();
  const state = {
    lotEvents: new Map(), participantEvents: new Map(),
    roles: new Map([[address(admin), ["ADMIN", "FARMER"]], [address(farmer), ["FARMER"]], [address(buyer), ["BUYER"]], [address(inspector), ["INSPECTOR"]]]),
  };
  const marketplace = {
    rolesOf: async (wallet) => state.roles.get(wallet.toLowerCase()) ?? [],
    lotEventsFromTransaction: async (hash) => state.lotEvents.get(hash) ?? [],
    participantEventsFromTransaction: async (hash) => state.participantEvents.get(hash) ?? [],
  };
  const chain = { isInspector: async () => false, certificate: async () => null };
  const { db, t } = fakeDb();
  const request = overrides.request ?? (async () => { throw new Error("offline"); });
  const server = createApp({ db, chain, marketplace, request, priceUrl: "http://price.test" }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, { token, method = "GET", body } = {}) => fetch(base + path, {
    method, headers: { ...(token && { authorization: "Bearer " + token }), ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  async function login(wallet) {
    const { message } = await call("/auth/challenge", { method: "POST", body: { wallet: wallet.address } }).then((r) => r.json());
    const { token } = await call("/auth/session", { method: "POST", body: { wallet: wallet.address, signature: await wallet.signMessage(message) } }).then((r) => r.json());
    return token;
  }
  const tokens = Object.fromEntries(await Promise.all(Object.entries({ admin, farmer, buyer, inspector, stranger }).map(async ([key, wallet]) => [key, await login(wallet)])));
  return { call, tokens, wallets: { admin, farmer, buyer, inspector, stranger }, state, t };
}

function lotEvent(kind, fields, sender) {
  return { kind, sender: sender.toLowerCase(), transactionHash: fields.transactionHash ?? null, logIndex: 0, timestamp: 1000, ...fields };
}

function registerEvent(wallet, fields) {
  return lotEvent("LOT_REGISTERED", { batchId: fields.lotRef, seller: wallet.toLowerCase(), cropCode: id(fields.crop).toLowerCase(),
    quantityKg: fields.quantityKg, grade: fields.grade }, wallet);
}
const lower = (wallet) => wallet.address.toLowerCase();

test("participant roles are public to read, audited when synced, and only the signing admin can sync", async (context) => {
  const { call, tokens, wallets, state, t } = await setup(context);
  assert.equal((await call("/participants/me")).status, 401);
  assert.equal((await call("/participants/me", { token: tokens.stray })).status, 401);
  const me = await call("/participants/me", { token: tokens.farmer }).then((r) => r.json());
  assert.deepEqual(me, { wallet: wallets.farmer.address.toLowerCase(), roles: ["FARMER"] });
  assert.deepEqual(await call("/participants/" + wallets.buyer.address).then((r) => r.json()).then((r) => r.roles), ["BUYER"]);
  assert.equal((await call("/participants/nope")).status, 400);

  const verifyTx = tx("role-verify");
  state.participantEvents.set(verifyTx, [
    { kind: "PARTICIPANT_VERIFIED", account: wallets.farmer.address.toLowerCase(), role: "WAREHOUSE", sender: wallets.admin.address.toLowerCase(), transactionHash: verifyTx, logIndex: 0 },
    { kind: "PARTICIPANT_REVOKED", account: wallets.stranger.address.toLowerCase(), role: "CARRIER", sender: wallets.admin.address.toLowerCase(), transactionHash: verifyTx, logIndex: 1 },
  ]);
  assert.equal((await call("/participants/roles/sync", { token: tokens.farmer, method: "POST", body: { transactionHash: verifyTx } })).status, 422);
  assert.equal((await call("/participants/roles/sync", { token: tokens.admin, method: "POST", body: { transactionHash: id("empty") } })).status, 422);
  assert.equal((await call("/participants/roles/sync", { token: tokens.admin, method: "POST", body: { transactionHash: ZERO } })).status, 400);
  const synced = await call("/participants/roles/sync", { token: tokens.admin, method: "POST", body: { transactionHash: verifyTx } });
  assert.equal(synced.status, 200);
  assert.deepEqual((await synced.json()).recorded.map((r) => r.kind), ["PARTICIPANT_VERIFIED", "PARTICIPANT_REVOKED"]);
  assert.deepEqual(t.audit.map((row) => [row.action, row.entityId]), [["participant.verify", wallets.farmer.address.toLowerCase()], ["participant.revoke", wallets.stranger.address.toLowerCase()]]);
});

test("lots require a confirmed registration event that matches the submitted details", async (context) => {
  const { call, tokens, wallets, state, t } = await setup(context);
  const ref = lotRef("wheat-1");
  const fields = { lotRef: ref, batchCode: "WHEAT-G2-001", crop: "WHEAT", quantityKg: 1200, grade: 2, location: "Lahore depot" };
  const goodTx = tx("register-wheat-1");
  state.lotEvents.set(goodTx, [registerEvent(wallets.farmer.address, fields)]);

  assert.equal((await call("/marketplace/lots", { method: "POST", body: { ...fields, transactionHash: goodTx } })).status, 401);
  for (const bad of [{ lotRef: ZERO }, { quantityKg: 0 }, { quantityKg: 1.5 }, { grade: 9 }, { crop: "w!" }, { location: "" }, { transactionHash: "0x12" }]) {
    assert.equal((await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, transactionHash: goodTx, ...bad } })).status, 400);
  }
  assert.equal((await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, transactionHash: id("missing") } })).status, 422);
  assert.equal((await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, grade: 1, transactionHash: goodTx } })).status, 422);
  // A registration signed by another wallet cannot be claimed.
  assert.equal((await call("/marketplace/lots", { token: tokens.buyer, method: "POST", body: { ...fields, transactionHash: goodTx } })).status, 422);

  const created = await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, transactionHash: goodTx } });
  assert.equal(created.status, 201);
  const lot = await created.json();
  assert.equal(lot.seller, wallets.farmer.address.toLowerCase());
  assert.equal(lot.verified, false);
  // Replaying the same confirmed transaction is idempotent; reusing the batch code for a new lot is not.
  const replay = await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, transactionHash: goodTx } });
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).id, lot.id);
  const otherRef = lotRef("wheat-2"), otherTx = tx("register-wheat-2");
  const otherFields = { ...fields, lotRef: otherRef };
  state.lotEvents.set(otherTx, [registerEvent(wallets.farmer.address, otherFields)]);
  assert.equal((await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...otherFields, transactionHash: otherTx } })).status, 409);

  assert.equal((await call("/marketplace/lots/mine", { token: tokens.farmer }).then((r) => r.json()))[0].id, lot.id);
  assert.equal((await call("/marketplace/lots/mine", { token: tokens.buyer }).then((r) => r.json())).length, 0);
  assert.equal((await call("/marketplace/lots/pending", { token: tokens.inspector }).then((r) => r.json())).length, 1);
  assert.ok(t.audit.some((row) => row.action === "marketplace.lot.register" && row.transactionHash === goodTx));
});

test("verification, listing, search, atomic reservation and delisting follow confirmed chain events", async (context) => {
  const { call, tokens, wallets, state, t } = await setup(context);
  const ref = lotRef("rice-1");
  const fields = { lotRef: ref, batchCode: "RICE-G1-001", crop: "RICE", quantityKg: 800, grade: 1, location: "Lahore depot" };
  const registerTx = tx("register-rice");
  state.lotEvents.set(registerTx, [registerEvent(wallets.farmer.address, fields)]);
  const lot = await call("/marketplace/lots", { token: tokens.farmer, method: "POST", body: { ...fields, transactionHash: registerTx } }).then((r) => r.json());

  // Listing before verification is refused.
  assert.equal((await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 250, transactionHash: tx("early") } })).status, 409);

  // Inspector verification.
  const certificateHash = id("certificate/rice-1");
  const verifyTx = tx("verify-rice");
  state.lotEvents.set(verifyTx, [lotEvent("LOT_VERIFIED", { batchId: ref, inspector: lower(wallets.inspector), certificateHash: id("wrong") }, wallets.inspector.address)]);
  assert.equal((await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.inspector, method: "POST", body: { certificateHash, transactionHash: verifyTx } })).status, 422, "certificate mismatch check");
  state.lotEvents.get(verifyTx)[0].certificateHash = certificateHash;
  assert.equal((await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.farmer, method: "POST", body: { certificateHash, transactionHash: verifyTx } })).status, 422);
  assert.equal((await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.inspector, method: "POST", body: { certificateHash, transactionHash: tx("no-verify") } })).status, 422);
  const verified = await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.inspector, method: "POST", body: { certificateHash, transactionHash: verifyTx } });
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).verified, true);
  assert.equal((await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.inspector, method: "POST", body: { certificateHash, transactionHash: verifyTx } })).status, 200);
  assert.equal((await call(`/marketplace/lots/${lot.id}/verify`, { token: tokens.inspector, method: "POST", body: { certificateHash, transactionHash: tx("verify-again") } })).status, 409);

  // Listing requires the seller's confirmed price, and relisting updates the active listing.
  const listTx = tx("list-rice");
  state.lotEvents.set(listTx, [lotEvent("LOT_LISTED", { batchId: ref, pricePerKg: 250 }, wallets.farmer.address)]);
  assert.equal((await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 251, transactionHash: listTx } })).status, 422);
  assert.equal((await call("/marketplace/listings", { token: tokens.buyer, method: "POST", body: { lotId: lot.id, pricePerKg: 250, transactionHash: listTx } })).status, 404);
  const listed = await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 250, transactionHash: listTx } });
  assert.equal(listed.status, 201);
  const listing = await listed.json();
  assert.equal(listing.status, "ACTIVE");
  assert.equal((await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 250, transactionHash: listTx } })).status, 200);

  const listTx2 = tx("list-rice-2");
  state.lotEvents.set(listTx2, [lotEvent("LOT_LISTED", { batchId: ref, pricePerKg: 265 }, wallets.farmer.address)]);
  const relisted = await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 265, transactionHash: listTx2 } }).then((r) => r.json());
  assert.equal(relisted.id, listing.id);
  assert.equal(relisted.pricePerKg, 265);

  // Search filters and validation.
  const search = await call("/marketplace/listings?crop=rice&grade=1&location=lahore&minPrice=200&maxPrice=300").then((r) => r.json());
  assert.equal(search.total, 1);
  assert.equal(search.items[0].batch.batchCode, "RICE-G1-001");
  assert.equal(await call("/marketplace/listings?crop=WHEAT").then((r) => r.json()).then((r) => r.total), 0);
  assert.equal((await call("/marketplace/listings?minPrice=300&maxPrice=200")).status, 400);
  assert.equal((await call("/marketplace/listings?grade=6")).status, 400);
  assert.equal((await call("/marketplace/listings?pageSize=51")).status, 400);

  // Reservation is atomic: only one buyer wins even if two confirmed transactions arrive.
  const buyerTx = tx("reserve-rice-buyer");
  const strangerTx = tx("reserve-rice-stranger");
  state.lotEvents.set(buyerTx, [lotEvent("LOT_RESERVED", { batchId: ref, buyer: lower(wallets.buyer) }, wallets.buyer.address)]);
  state.lotEvents.set(strangerTx, [lotEvent("LOT_RESERVED", { batchId: ref, buyer: lower(wallets.buyer) }, wallets.stranger.address)]);
  assert.equal((await call(`/marketplace/listings/${listing.id}/reserve`, { token: tokens.stranger, method: "POST", body: { transactionHash: strangerTx } })).status, 422);
  assert.equal((await call(`/marketplace/listings/${listing.id}/reserve`, { token: tokens.buyer, method: "POST", body: { transactionHash: id("no-reserve") } })).status, 422);
  const reserved = await call(`/marketplace/listings/${listing.id}/reserve`, { token: tokens.buyer, method: "POST", body: { transactionHash: buyerTx } });
  assert.equal(reserved.status, 200);
  const reservedBody = await reserved.json();
  assert.equal(reservedBody.status, "RESERVED");
  assert.equal(reservedBody.reservedBy, wallets.buyer.address.toLowerCase());
  assert.equal((await call(`/marketplace/listings/${listing.id}/reserve`, { token: tokens.buyer, method: "POST", body: { transactionHash: buyerTx } })).status, 200, "same tx is idempotent");
  assert.equal((await call(`/marketplace/listings/${listing.id}/reserve`, { token: tokens.buyer, method: "POST", body: { transactionHash: tx("reserve-second") } })).status, 409);
  assert.equal(await call("/marketplace/listings?crop=RICE").then((r) => r.json()).then((r) => r.total), 0, "reserved lots leave the public catalogue");
  assert.equal((await call(`/marketplace/listings/${listing.id}/sold`, { token: tokens.buyer, method: "POST", body: { transactionHash: tx("sold-early") } })).status, 422);

  // Release returns the lot to the catalogue; delisting removes it for good.
  const releaseTx = tx("release-rice");
  state.lotEvents.set(releaseTx, [lotEvent("RESERVATION_RELEASED", { batchId: ref }, wallets.admin.address)]);
  const released = await call(`/marketplace/listings/${listing.id}/release`, { token: tokens.admin, method: "POST", body: { transactionHash: releaseTx } });
  assert.equal(released.status, 200);
  const releasedBody = await released.json();
  assert.equal(releasedBody.status, "ACTIVE");
  assert.equal(releasedBody.reservedBy, null);

  const listTx3 = tx("list-rice-3");
  state.lotEvents.set(listTx3, [lotEvent("LOT_LISTED", { batchId: ref, pricePerKg: 270 }, wallets.farmer.address)]);
  // Current active listing has 265; the chain event price must match the submitted price.
  const resold = await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 270, transactionHash: listTx3 } });
  assert.equal(resold.status, 200);

  const delistTx = tx("delist-rice");
  state.lotEvents.set(delistTx, [lotEvent("LOT_DELISTED", { batchId: ref }, wallets.farmer.address)]);
  assert.equal((await call(`/marketplace/listings/${listing.id}/cancel`, { token: tokens.buyer, method: "POST", body: { transactionHash: delistTx } })).status, 404);
  const delisted = await call(`/marketplace/listings/${listing.id}/cancel`, { token: tokens.farmer, method: "POST", body: { transactionHash: delistTx } });
  assert.equal(delisted.status, 200);
  assert.equal((await delisted.json()).status, "CANCELLED");
  assert.equal(await call("/marketplace/listings?crop=RICE").then((r) => r.json()).then((r) => r.total), 0);

  // A second reservation released and then marked sold by an auction/escrow contract.
  const listTx4 = tx("list-rice-4");
  state.lotEvents.set(listTx4, [lotEvent("LOT_LISTED", { batchId: ref, pricePerKg: 280 }, wallets.farmer.address)]);
  const fresh = await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 280, transactionHash: listTx4 } }).then((r) => r.json());
  const reserveTx2 = tx("reserve-rice-2");
  state.lotEvents.set(reserveTx2, [lotEvent("LOT_RESERVED", { batchId: ref, buyer: lower(wallets.buyer) }, wallets.buyer.address)]);
  assert.equal((await call(`/marketplace/listings/${fresh.id}/reserve`, { token: tokens.buyer, method: "POST", body: { transactionHash: reserveTx2 } })).status, 200);
  const soldTx = tx("mark-sold");
  state.lotEvents.set(soldTx, [lotEvent("LOT_SOLD", { batchId: ref, buyer: lower(wallets.buyer) }, wallets.admin.address)]);
  const sold = await call(`/marketplace/listings/${fresh.id}/sold`, { token: tokens.admin, method: "POST", body: { transactionHash: soldTx } });
  assert.equal(sold.status, 200);
  assert.equal((await sold.json()).status, "SOLD");
  const listTx5 = tx("list-rice-5");
  state.lotEvents.set(listTx5, [lotEvent("LOT_LISTED", { batchId: ref, pricePerKg: 290 }, wallets.farmer.address)]);
  assert.equal((await call("/marketplace/listings", { token: tokens.farmer, method: "POST", body: { lotId: lot.id, pricePerKg: 290, transactionHash: listTx5 } })).status, 409, "sold lot cannot be relisted");
  assert.equal((await call("/marketplace/listings/not-a-uuid/reserve", { token: tokens.buyer, method: "POST", body: { transactionHash: buyerTx } })).status, 400);
  assert.ok(t.audit.some((row) => row.action === "marketplace.listing.sold"));
});

test("price history validates filters and forecast degrades gracefully when the ML service is down", async (context) => {
  const { call, t } = await setup(context);
  const now = Date.now();
  for (let day = 1; day <= 45; day++) {
    t.prices.push({ id: "p" + day, crop: "WHEAT", market: "Karachi", date: new Date(now - (45 - day) * 86400000),
      price: 200 + day + (day % 3), simulated: day === 45 });
  }
  t.prices.push({ id: "old", crop: "WHEAT", market: "Karachi", date: new Date(now - 400 * 86400000), price: 150, simulated: true });

  assert.equal((await call("/prices/history?days=5")).status, 400);
  assert.equal((await call("/prices/history?crop=X")).status, 400);
  assert.equal((await call("/prices/history?market=")).status, 400);
  const history = await call("/prices/history?crop=WHEAT&market=Karachi&days=30").then((r) => r.json());
  assert.equal(history.crop, "WHEAT");
  assert.equal(history.market, "Karachi");
  assert.equal(history.points.length, 30);
  assert.equal(history.simulated, true);
  assert.equal(history.points[0].price, 200 + 16 + (16 % 3));

  const dry = await call("/prices/forecast?crop=MAIZE&market=Lahore").then((r) => r.json());
  assert.equal(dry.status, "unavailable");
  assert.match(dry.message, /35 price points/);

  let sent;
  const okSetup = await setup(context, { request: async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ status: "ok", model_version: "price-v1", timestamp: "2026-12-22T00:00:00Z",
      predictions: [{ date: "2026-12-23", price: 250.2, low: 240.1, high: 260.3 }], disclaimer: "simulated" }) };
  } });
  for (let day = 1; day <= 40; day++) {
    okSetup.t.prices.push({ id: "q" + day, crop: "WHEAT", market: "Karachi", date: new Date(now - (40 - day) * 86400000), price: 200 + day, simulated: true });
  }
  const forecast = await okSetup.call("/prices/forecast?crop=wheat&market=Karachi").then((r) => r.json());
  assert.equal(forecast.status, "ok");
  assert.equal(sent.url, "http://price.test/predict/price");
  assert.equal(sent.body.crop, "WHEAT");
  assert.equal(sent.body.history.length, 40);
  assert.equal(sent.body.horizon_days, 7);
  assert.equal(forecast.predictions[0].price, 250.2);
  // The latest 60 snapshots are sent in ascending date order.
  assert.equal(sent.body.history[0], 201);
  assert.equal(sent.body.history.at(-1), 240);

  const rejected = await setup(context, { request: async () => ({ ok: false, status: 503, json: async () => ({ reason: "model not trained" }) }) });
  for (let day = 1; day <= 40; day++) rejected.t.prices.push({ id: "r" + day, crop: "WHEAT", market: "Karachi", date: new Date(now - day * 86400000), price: 100 + day });
  assert.deepEqual(await rejected.call("/prices/forecast").then((r) => r.json()), { status: "unavailable", message: "model not trained" });

  const invalid = await setup(context, { request: async () => ({ ok: true, status: 200, json: async () => ({ status: "ok", model_version: "v", predictions: [{ price: "bad" }] }) }) });
  for (let day = 1; day <= 40; day++) invalid.t.prices.push({ id: "s" + day, crop: "WHEAT", market: "Karachi", date: new Date(now - day * 86400000), price: 100 + day });
  assert.equal((await invalid.call("/prices/forecast").then((r) => r.json())).status, "unavailable");
});

test("marketplace log descriptions map neutral event fields", () => {
  const seller = "0x00000000000000000000000000000000000000aa";
  const batchId = lotRef("log");
  assert.deepEqual(describeMarketplaceEvent({ name: "LotRegistered", args: { batchId, seller, cropCode: id("WHEAT"), quantity: 500n, grade: 2n } }, seller, tx("log"), 3, 1234),
    { sender: seller, transactionHash: tx("log"), logIndex: 3, timestamp: 1234, kind: "LOT_REGISTERED", batchId, seller, cropCode: id("WHEAT").toLowerCase(), quantityKg: 500, grade: 2 });
  assert.equal(describeMarketplaceEvent({ name: "Withdrawn", args: {} }, seller, tx("x"), 0, 1), null);
  const released = describeMarketplaceEvent({ name: "ReservationReleased", args: { batchId } }, seller, tx("r"), 0, 1);
  assert.equal(released.kind, "RESERVATION_RELEASED");
  assert.equal(released.batchId, batchId);
});
