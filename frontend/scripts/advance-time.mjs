// Usage: node scripts/advance-time.mjs <seconds>
// Local development only: moves the Hardhat chain clock forward so funding, delivery and acceptance
// deadlines can be demonstrated without waiting. Rejects non-local chains.
import { JsonRpcProvider } from "ethers";

const seconds = Number(process.argv[2]);
if (!Number.isInteger(seconds) || seconds <= 0 || seconds > 90 * 86400) throw new Error("Usage: advance-time.mjs <seconds up to 7776000>");
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337");
await provider.send("evm_increaseTime", [seconds]);
await provider.send("evm_mine", []);
console.log("Chain time advanced by " + seconds + " seconds.");
