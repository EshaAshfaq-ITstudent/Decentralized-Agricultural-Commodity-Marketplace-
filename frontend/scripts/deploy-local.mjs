import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ContractFactory, JsonRpcProvider } from "ethers";

const checkout = process.argv[2];
if (!checkout) throw new Error("Pass the path to the compiled contracts checkout.");
const output = process.env.AGROTRUST_DEPLOYMENT ?? new URL("../public/local-deployment.json", import.meta.url);
try {
  await access(output);
  throw new Error("Deployment file already exists. Preserve or archive it before deploying.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
const signer = await provider.getSigner(0);
const deployment = { chainId: 31337, contracts: {} };

for (const name of ["ForwardAuction", "ReverseAuction", "QualityCertificate"]) {
  const artifactPath = resolve(checkout, "artifacts", "contracts", name + ".sol", name + ".json");
  const { abi, bytecode } = JSON.parse(await readFile(artifactPath, "utf8"));
  const factory = new ContractFactory(abi, bytecode, signer);
  const contract = name === "QualityCertificate"
    ? await factory.deploy(await signer.getAddress()) : await factory.deploy();
  await contract.waitForDeployment();
  const receipt = await contract.deploymentTransaction().wait();
  deployment.contracts[name] = { address: await contract.getAddress(), abi, block: receipt.blockNumber, blockHash: receipt.blockHash };
}
await mkdir(new URL("../public/", import.meta.url), { recursive: true });
await writeFile(output, JSON.stringify(deployment, null, 2), { flag: "wx" });
console.log("Local deployment written for the browser on chain 31337.");
