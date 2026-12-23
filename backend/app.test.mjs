import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Wallet, id } from "ethers";
import { createApp } from "./app.mjs";

test("wallet auth is one-use; routes validate data and enforce inspector role", async (context) => {
  const wallet = Wallet.createRandom();
  const address = wallet.address.toLowerCase();
  const db = { inspection: { create: async ({ data }) => data } };
  const chain = { isInspector: async () => false, certificate: async () => null };
  const server = createApp({ db, chain }).listen(0, "127.0.0.1");
  context.after(() => server.close());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body, token) => fetch(base + path, { method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body) });

  assert.equal((await post("/inspections", { lotRef: id("lot") })).status, 401);
  const challenge = await post("/auth/challenge", { wallet: address }).then((response) => response.json());
  const signature = await wallet.signMessage(challenge.message);
  const signed = { wallet: address, signature };
  const session = await post("/auth/session", signed);
  assert.equal(session.status, 200);
  const { token, expiresIn } = await session.json();
  assert.equal(expiresIn, 1800);
  assert.equal((await post("/auth/session", signed)).status, 401);
  assert.equal((await post("/inspections", { lotRef: "invalid" }, token)).status, 400);
  const created = await post("/inspections", { lotRef: id("lot") }, token);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).requester, address);
  assert.equal((await post("/inspections/11111111-1111-1111-1111-111111111111/approve", { reportHash: id("report") }, token)).status, 403);
  assert.equal((await fetch(base + "/certificates/9")).status, 404);
  const future = Date.now() + (expiresIn + 1) * 1000;
  context.mock.method(Date, "now", () => future);
  assert.equal((await post("/inspections", { lotRef: id("lot") }, token)).status, 401);
});
