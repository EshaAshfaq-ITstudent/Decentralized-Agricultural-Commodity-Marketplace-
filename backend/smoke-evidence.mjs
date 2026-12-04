import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";

const deploy = JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT ?? new URL("../frontend/public/local-deployment.json", import.meta.url)));
const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
assert.equal((await rpc.getNetwork()).chainId, 31337n);
const admin = await rpc.getSigner(0);
const requester = await rpc.getSigner(1);
const inspector = await rpc.getSigner(2);
const outsider = await rpc.getSigner(3);
const { address, abi } = deploy.contracts.QualityCertificate;
await (await new Contract(address, abi, admin).setInspector(await inspector.getAddress(), true)).wait();

const base = "http://127.0.0.1:3001";
const call = (path, { token, method = "GET", body, mime = "application/json" } = {}) => fetch(base + path, {
  method, headers: { ...(token && { authorization: "Bearer " + token }), ...(body && { "content-type": mime }) },
  body: body && (mime === "application/json" ? JSON.stringify(body) : body),
});
async function login(wallet) {
  const account = await wallet.getAddress();
  const { message } = await call("/auth/challenge", { method: "POST", body: { wallet: account } }).then((r) => r.json());
  const response = await call("/auth/session", { method: "POST", body: { wallet: account, signature: await wallet.signMessage(message) } });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}
const [owner, reviewer, unrelated] = await Promise.all([requester, inspector, outsider].map(login));
const response = await call("/inspections", { token: owner, method: "POST", body: { lotRef: id("quality-evidence-review-" + Date.now()) } });
assert.equal(response.status, 201);
const item = await response.json();
const path = "/inspections/" + item.id;
const image = await readFile(process.argv[2] ?? ".artifacts/wheat-sample.jpg");
const upload = (token) => call(path + "/evidence", { token, method: "PUT", body: image, mime: "image/jpeg" });
const reject = (token, remarks) => call(path + "/reject", { token, method: "POST", body: { remarks } });
assert.equal((await upload(unrelated)).status, 404);
const saved = await upload(owner);
assert.equal(saved.status, 200);
const evidence = await saved.json();
assert.equal(evidence.prediction.advisory, true);
assert.equal(typeof evidence.prediction.review_required, "boolean");
assert.equal(evidence.evidence, undefined);
assert.equal((await call(path + "/evidence", { token: unrelated })).status, 404);
const attachment = await call(path + "/evidence", { token: reviewer });
assert.equal(attachment.status, 200);
assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), image);
assert.equal((await reject(owner, "not authorized")).status, 403);
assert.equal((await reject(reviewer, "")).status, 400);
const decided = await reject(reviewer, "Image does not support the submitted lot assessment.");
assert.equal(decided.status, 200);
assert.equal((await decided.json()).status, "REJECTED");
assert.equal((await upload(owner)).status, 404);
assert.equal((await call(path + "/approve", { token: reviewer, method: "POST", body: { reportHash: id("report") } })).status, 409);
const certificate = await call("/certificates/1").then((r) => r.json());
assert.equal(certificate.chainId, 31337);
assert.match(certificate.transactionHash, /^0x[0-9a-f]{64}$/i);
console.log("Evidence access, advisory prediction, rejection remarks, locked decision and certificate transaction verified.");
