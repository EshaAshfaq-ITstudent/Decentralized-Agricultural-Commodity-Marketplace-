import { JsonRpcProvider, ZeroAddress, formatEther, getAddress, parseEther } from "ethers";

const addresses = process.argv.slice(2).map(getAddress);
if (new Set(addresses).size !== 2 || addresses.length !== 2 || addresses.includes(ZeroAddress)) {
  throw new Error("Pass exactly two distinct development wallet public addresses.");
}
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const fundingAccount = await provider.getSigner(0);
const target = parseEther("10");
for (const to of addresses) {
  const before = await provider.getBalance(to);
  if (before < target) await (await fundingAccount.sendTransaction({ to, value: target - before })).wait();
  const after = BigInt(await provider.send("eth_getBalance", [to, "latest"]));
  console.log(to + ": " + formatEther(after) + " local test ETH");
}
