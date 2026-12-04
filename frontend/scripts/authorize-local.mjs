import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, getAddress } from "ethers";

const address = getAddress(process.argv[2]);
const config = JSON.parse(await readFile(process.env.AGROTRUST_DEPLOYMENT ?? new URL("../public/local-deployment.json", import.meta.url), "utf8"));
const provider = new JsonRpcProvider("http://127.0.0.1:8545");
if ((await provider.getNetwork()).chainId !== 31337n || config.chainId !== 31337) throw new Error("Expected local Hardhat chain");
const { address: registry, abi } = config.contracts.QualityCertificate;
const contract = new Contract(registry, abi, await provider.getSigner(0));
await (await contract.setInspector(address, true)).wait();
console.log("Local inspector authorized: " + address);
