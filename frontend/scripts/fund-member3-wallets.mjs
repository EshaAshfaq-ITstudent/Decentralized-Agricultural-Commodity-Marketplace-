// Usage: node scripts/fund-member3-wallets.mjs <address> [<address> ...up to 6]
// Local development only: tops each public address up to 10 local test ETH from Hardhat account 0.
import { JsonRpcProvider, ZeroAddress, formatEther, getAddress, parseEther } from "ethers";

const addresses = process.argv.slice(2).map(getAddress);
if (addresses.length < 1 || addresses.length > 6 || new Set(addresses).size !== addresses.length || addresses.includes(ZeroAddress)) {
  throw new Error("Pass 1 to 6 distinct development wallet public addresses.");
}
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const funder = await provider.getSigner(0);
const target = parseEther("10");
for (const to of addresses) {
  const before = BigInt(await provider.send("eth_getBalance", [to, "latest"]));
  if (before < target) await (await funder.sendTransaction({ to, value: target - before })).wait();
  console.log(to + ": " + formatEther(BigInt(await provider.send("eth_getBalance", [to, "latest"]))) + " local test ETH");
}
