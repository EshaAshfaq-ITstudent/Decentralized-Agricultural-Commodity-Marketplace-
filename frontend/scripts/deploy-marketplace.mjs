import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ContractFactory, JsonRpcProvider } from "ethers";

// Deploys Member 1's ParticipantRegistry and Marketplace next to the existing local deployment.
// Usage: node frontend/scripts/deploy-marketplace.mjs <path-to-compiled-contracts-checkout>
const checkout = process.argv[2];
if (!checkout) throw new Error("Pass the path to the compiled contracts checkout (the repository root).");
const output = process.env.AGROTRUST_MARKETPLACE ?? new URL("../public/local-marketplace.json", import.meta.url);
const fundingWindow = Number(process.env.AGROTRUST_FUNDING_WINDOW ?? 86400);
if (!Number.isSafeInteger(fundingWindow) || fundingWindow < 1) throw new Error("AGROTRUST_FUNDING_WINDOW must be a positive number of seconds.");
try {
  await access(output);
  throw new Error("A marketplace deployment already exists. Preserve or archive it before deploying again.");
} catch (error) { if (error.code !== "ENOENT") throw error; }

const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const admin = await provider.getSigner(0);
const adminAddress = await admin.getAddress();
const artifact = async (path, name) => JSON.parse(await readFile(resolve(checkout, "artifacts", "contracts", path, name + ".json"), "utf8"));

async function deploy(path, name, ...args) {
  const { abi, bytecode } = await artifact(path, name);
  const contract = await new ContractFactory(abi, bytecode, admin).deploy(...args);
  await contract.waitForDeployment();
  const receipt = await contract.deploymentTransaction().wait();
  return { contract, entry: { address: await contract.getAddress(), abi, block: receipt.blockNumber, blockHash: receipt.blockHash } };
}

const registry = await deploy("ParticipantRegistry.sol", "ParticipantRegistry", adminAddress);
const marketplace = await deploy("Marketplace.sol", "Marketplace", adminAddress, registry.entry.address, fundingWindow);

await mkdir(new URL("../public/", import.meta.url), { recursive: true });
await writeFile(output, JSON.stringify({ chainId: 31337, fundingWindow, contracts: {
  ParticipantRegistry: registry.entry, Marketplace: marketplace.entry } }, null, 2), { flag: "wx" });
console.log("Participant registry and marketplace deployed on chain 31337.");
