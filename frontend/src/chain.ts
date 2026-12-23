import { BrowserProvider, Contract, JsonRpcProvider, type Eip1193Provider, type InterfaceAbi } from "ethers";

export type Wallet = Eip1193Provider & { on?: (name: string, listener: () => void) => void; removeListener?: (name: string, listener: () => void) => void };
export type Mode = "ForwardAuction" | "ReverseAuction";
export type Deployment = { address: string; abi: InterfaceAbi; block: number };
export type Listing = { creator: string; subjectRef: string; closesAt: bigint; status: bigint; priceLimit: bigint; leader: string; leadingPrice: bigint; leadingLotRef: string };

export const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
export const wallet = () => (window as Window & { ethereum?: Wallet }).ethereum;

export async function signer() {
  const injected = wallet();
  if (!injected) throw new Error("Install MetaMask to submit transactions.");
  const provider = new BrowserProvider(injected);
  if ((await provider.getNetwork()).chainId !== 31337n) {
    throw new Error("Select the local Hardhat network (chain ID 31337) in MetaMask.");
  }
  return provider.getSigner();
}

export async function deployments(): Promise<Record<Mode | "QualityCertificate", Deployment>> {
  const response = await fetch(import.meta.env.VITE_AGROTRUST_DEPLOYMENT ?? "/local-deployment.json", { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Run the local deployment script to connect the auction catalogue.");
  }
  const config = await response.json();
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) {
    throw new Error("Expected local Hardhat chain 31337.");
  }
  if (await rpc.getCode(config.contracts.ForwardAuction.address) === "0x") {
    throw new Error("Local contracts are missing. Redeploy after restarting Hardhat.");
  }
  return config.contracts;
}

export async function submitTransaction(action: () => Promise<{ hash: string; wait: () => Promise<unknown> }>, notify: (state: string) => void) {
  notify("Confirm in MetaMask");
  try {
    const tx = await action();
    notify("Pending: " + tx.hash);
    await tx.wait();
    notify("Confirmed: " + tx.hash);
  } catch (error) {
    const rejected = !!error && typeof error === "object" && "code" in error
      && (error.code === "ACTION_REJECTED" || error.code === 4001);
    notify(rejected ? "Rejected in MetaMask" : "Failed: " + (error instanceof Error ? error.message : String(error)));
  }
}

export const readContract = (deployment: Deployment) => new Contract(deployment.address, deployment.abi, rpc);
