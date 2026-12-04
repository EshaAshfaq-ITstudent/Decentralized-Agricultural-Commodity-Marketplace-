import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Contract, JsonRpcProvider, id } from "ethers";
import { deadlineFromLatest, localChainTime, parseTotalEth } from "../src/local-auction.mjs";

const deployment = JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT ?? new URL("../public/local-deployment.json", import.meta.url)));
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
assert.equal((await provider.getNetwork()).chainId, 31337n);
assert.equal(deployment.chainId, 31337);
const [seller, buyer, third] = await Promise.all([0, 1, 2].map((index) => provider.getSigner(index)));
const lot = id("review-lot-" + Date.now());
const request = id("review-rfq-" + Date.now());
const latest = await provider.getBlock("latest");
const deadline = deadlineFromLatest(latest.timestamp, 32);
const at = (name, participant) => new Contract(deployment.contracts[name].address, deployment.contracts[name].abi, participant);
const forward = at("ForwardAuction", seller);
const reverse = at("ReverseAuction", buyer);

async function create(contract, ref, price) {
  const receipt = await (await contract.create(ref, deadline, parseTotalEth(price))).wait();
  return contract.interface.parseLog(receipt.logs[0]).args.id;
}
async function rejects(action, reason) {
  await assert.rejects(action, (error) => error.revert?.name === reason || error.message.includes(reason));
}
const f = await create(forward, lot, "0.4");
const r = await create(reverse, request, "0.8");

await rejects(forward.finalize.staticCall(f), "AuctionStillRunning");
await rejects(forward.bid.staticCall(f, parseTotalEth("0.45")), "CreatorCannotBid");
await rejects(forward.connect(buyer).bid.staticCall(f, parseTotalEth("0.39")), "InvalidPrice");
await (await forward.connect(buyer).bid(f, parseTotalEth("0.46"))).wait();
await rejects(forward.connect(third).bid.staticCall(f, parseTotalEth("0.46")), "InvalidPrice");
await (await forward.connect(third).bid(f, parseTotalEth("0.51"))).wait();
await rejects(reverse.connect(seller).offer.staticCall(r, parseTotalEth("0.81"), lot), "InvalidPrice");
await rejects(reverse.connect(seller).offer.staticCall(r, parseTotalEth("0.75"), "0x" + "0".repeat(64)), "MissingLot");
await (await reverse.connect(seller).offer(r, parseTotalEth("0.74"), lot)).wait();
await rejects(reverse.connect(third).offer.staticCall(r, parseTotalEth("0.74"), lot), "InvalidPrice");
await (await reverse.connect(third).offer(r, parseTotalEth("0.69"), lot)).wait();

const head = await provider.getBlock("latest");
const remaining = deadline - localChainTime(head.timestamp);
if (remaining > 0) await delay((remaining + 1) * 1000);
// Mining a normal local block advances a quiet node to wall time without setting its clock.
await provider.send("evm_mine", []);
await rejects(forward.connect(buyer).bid.staticCall(f, parseTotalEth("0.6")), "AuctionEnded");
await rejects(reverse.connect(seller).offer.staticCall(r, parseTotalEth("0.6"), lot), "AuctionEnded");
await (await forward.connect(buyer).finalize(f)).wait();
await (await reverse.connect(seller).finalize(r)).wait();
await rejects(forward.finalize.staticCall(f), "AuctionNotOpen");

for (const [market, auctionId, expected] of [[forward, f, "0.51"], [reverse, r, "0.69"]]) {
  const result = await market.getAuction(auctionId);
  assert.equal(result.status, 3n);
  assert.equal(result.leader, await third.getAddress());
  assert.equal(result.leadingPrice, parseTotalEth(expected));
  assert.equal(result.leadingLotRef, lot);
  assert.equal((await market.queryFilter(market.filters.BidAccepted(auctionId))).length, 2);
}
console.log("Forward #" + f + " and reverse #" + r + " finalized with authenticated on-chain winners, bid history, and correct wei prices.");
