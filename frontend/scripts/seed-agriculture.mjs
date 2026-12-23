import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, id } from "ethers";
import { deadlineFromLatest, localChainTime, parseTotalEth, showTotalEth } from "../src/local-auction.mjs";

const read = async (file) => JSON.parse(await readFile(new URL("../public/" + file, import.meta.url), "utf8"));
const deployment = process.env.AGROTRUST_DEPLOYMENT ? JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT, "utf8")) : await read("local-deployment.json");
const fixtures = await read("agriculture-demo.json");
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if (deployment.chainId !== 31337 || (await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain.");
const seconds = 7 * 86400;
for (const fixture of fixtures) {
  const contract = deployment.contracts[fixture.mode];
  if (await provider.getCode(contract.address) === "0x") throw new Error("The recorded contract is missing from this chain.");
  const creator = await provider.getSigner(fixture.creatorIndex);
  const bidder = await provider.getSigner(fixture.participantIndex);
  const auction = new Contract(contract.address, contract.abi, creator);
  const subject = id(fixture.reference);
  const block = await provider.getBlock("latest");
  const created = await auction.queryFilter(auction.filters.AuctionCreated(null, await creator.getAddress(), subject), contract.block);
  let active;
  for (const event of created) {
    const listing = await auction.getAuction(event.args.id);
    if (listing.status === 1n && listing.closesAt > BigInt(localChainTime(block.timestamp))) {
      active = { id: event.args.id, listing };
      break;
    }
  }
  if (!active) {
    const receipt = await (await auction.create(subject, deadlineFromLatest(block.timestamp, seconds), parseTotalEth(fixture.limitEth))).wait();
    const event = receipt.logs.map((log) => auction.interface.parseLog(log)).find((entry) => entry?.name === "AuctionCreated");
    active = { id: event.args.id, listing: await auction.getAuction(event.args.id) };
  }
  if (active.listing.leadingPrice === 0n) {
    const market = auction.connect(bidder);
    const price = parseTotalEth(fixture.leadingEth);
    const tx = fixture.mode === "ForwardAuction" ? await market.bid(active.id, price)
      : await market.offer(active.id, price, id(fixture.reference + "/supplier-lot"));
    await tx.wait();
  }
  const listing = await auction.getAuction(active.id);
  console.log(fixture.mode + " #" + active.id + " | " + fixture.commodity + " | " + fixture.quantity + " | "
    + fixture.grade + " | " + showTotalEth(listing.leadingPrice) + " | " + await creator.getAddress() + " / " + listing.leader);
}
