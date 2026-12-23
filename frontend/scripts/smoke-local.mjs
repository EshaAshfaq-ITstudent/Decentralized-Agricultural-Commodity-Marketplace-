import assert from "node:assert/strict";
import { Contract, JsonRpcProvider, id } from "ethers";

const browser = "http://127.0.0.1:5173";
const deployment = await fetch(browser + "/local-deployment.json").then((response) => response.json());
const health = await fetch(browser + "/quality-api/health").then((response) => response.json());
assert.equal(health.status, "ready");
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
assert.equal((await provider.getNetwork()).chainId, 31337n);
const creator = await provider.getSigner(0);
const participant = await provider.getSigner(1);
const address = await participant.getAddress();
const lot = id("smoke-lot");
const deadline = (await provider.getBlock("latest")).timestamp + 120;

for (const name of ["ForwardAuction", "ReverseAuction"]) {
  const { address: contractAddress, abi } = deployment.contracts[name];
  const contract = new Contract(contractAddress, abi, creator);
  const reverse = name === "ReverseAuction";
  const ref = reverse ? id("smoke-request") : lot;
  const receipt = await (await contract.create(ref, deadline, 100n)).wait();
  const event = receipt.logs.map((log) => contract.interface.parseLog(log)).find((log) => log?.name === "AuctionCreated");
  assert.ok(event);
  const auctionId = event.args.id;
  const bidder = contract.connect(participant);
  await (reverse ? await bidder.offer(auctionId, 90n, lot) : await bidder.bid(auctionId, 110n)).wait();
  const listing = await contract.getAuction(auctionId);
  assert.equal(listing.leader, address);
  assert.equal(listing.leadingLotRef, lot);
  assert.equal(listing.leadingPrice, reverse ? 90n : 110n);
  const bids = await contract.queryFilter(contract.filters.BidAccepted(auctionId), receipt.blockNumber);
  assert.equal(bids.length, 1);
  console.log(name + " creation, participation, and history verified at auction " + auctionId);
}
console.log("Prediction health checked through the frontend proxy: " + health.model_version);
