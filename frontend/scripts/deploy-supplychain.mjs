import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ContractFactory, JsonRpcProvider } from "ethers";

// Deploys Member 4's contracts next to the existing local deployment. Usage:
//   node frontend/scripts/deploy-supplychain.mjs <path-to-compiled-contracts-checkout>
// Escrow is Member 3's module. Until it exists, a MOCK escrow status contract stands in (local chain only).
const checkout = process.argv[2];
if (!checkout) throw new Error("Pass the path to the compiled contracts checkout (the repository root).");
const base = process.env.AGROTRUST_DEPLOYMENT ?? new URL("../public/local-deployment.json", import.meta.url);
const output = process.env.AGROTRUST_SUPPLYCHAIN ?? new URL("../public/local-supplychain.json", import.meta.url);
try {
  await access(output);
  throw new Error("A supply chain deployment already exists. Preserve or archive it before deploying again.");
} catch (error) { if (error.code !== "ENOENT") throw error; }

const existing = JSON.parse(await readFile(base, "utf8"));
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n || existing.chainId !== 31337) throw new Error("Expected local Hardhat chain 31337.");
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

const receipts = await deploy("WarehouseReceipt.sol", "WarehouseReceipt", adminAddress, existing.contracts.QualityCertificate.address);
const escrow = await deploy("mocks/MockEscrowStatus.sol", "MockEscrowStatus");
const supply = await deploy("SupplyChain.sol", "SupplyChain", adminAddress, receipts.entry.address, escrow.entry.address);
await (await receipts.contract.setOperator(supply.entry.address, true)).wait(); // SupplyChain redeems receipts on collection

await mkdir(new URL("../public/", import.meta.url), { recursive: true });
await writeFile(output, JSON.stringify({ chainId: 31337, contracts: {
  WarehouseReceipt: receipts.entry, SupplyChain: supply.entry, MockEscrowStatus: escrow.entry } }, null, 2), { flag: "wx" });
console.log("Supply chain contracts deployed on chain 31337 (escrow is a LOCAL MOCK).");
