// Usage: node scripts/authorize-member3.mjs arbitrator|reporter <wallet address>
// Local development only: the deployer (administrator, account 0) authorizes a dispute arbitrator
// or a delivery reporter. Production role management stays with the team-controlled administrator.
import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, getAddress } from "ethers";

const [role, wallet] = process.argv.slice(2);
if (!["arbitrator", "reporter"].includes(role) || !wallet) throw new Error("Usage: authorize-member3.mjs arbitrator|reporter <address>");
const address = getAddress(wallet);
const config = JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT ?? new URL("../public/local-deployment.json", import.meta.url), "utf8"));
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n || config.chainId !== 31337) throw new Error("Expected local Hardhat chain");
const admin = await provider.getSigner(0);
const name = role === "arbitrator" ? "DisputeResolution" : "Escrow";
const { address: target, abi } = config.contracts[name] ?? {};
if (!target) throw new Error(name + " is missing. Redeploy with the Member 3 deployment script.");
const contract = new Contract(target, abi, admin);
await (await (role === "arbitrator" ? contract.setArbitrator(address, true) : contract.setDeliveryReporter(address, true))).wait();
console.log("Authorized " + role + ": " + address);
