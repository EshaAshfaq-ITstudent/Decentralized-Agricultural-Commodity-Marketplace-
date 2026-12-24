import { BrowserProvider, Contract, JsonRpcProvider, type InterfaceAbi } from "ethers";
import { currentWallet, type Wallet } from "./wallets";

export type { Wallet };
export type Mode = "ForwardAuction" | "ReverseAuction";
export type Deployment = { address: string; abi: InterfaceAbi; block: number };
export type Listing = { creator: string; subjectRef: string; closesAt: bigint; status: bigint; priceLimit: bigint; leader: string; leadingPrice: bigint; leadingLotRef: string };

export const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
/** The wallet the person selected (any EIP-6963 wallet), falling back to the first detected browser wallet. */
export const wallet = () => currentWallet()?.provider;

const localChain = { chainId: "0x7a69", chainName: "Hardhat Local", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["http://127.0.0.1:8545"] };

async function switchToLocalChain(injected: Wallet) {
  try {
    await injected.request({ method: "wallet_switchEthereumChain", params: [{ chainId: localChain.chainId }] });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code === 4001) throw error; // the person declined the switch
    // 4902 (or a wallet-specific code) means the network is unknown: offer to add it.
    await injected.request({ method: "wallet_addEthereumChain", params: [localChain] });
  }
}

export async function signer() {
  const own = await import("./agroWallet");
  if (own.isWalletUnlocked()) return own.signerOrThrow();
  const injected = wallet();
  if (!injected) {
    throw new Error(own.hasStoredWallet()
      ? "Unlock your AgroTrust wallet on the My wallet page to continue."
      : "No wallet connected. Create the built-in AgroTrust wallet on the My wallet page, or install a browser wallet extension.");
  }
  if (own.hasStoredWallet()) {
    // A stored but locked AgroTrust wallet is shown in the top bar; only use an extension that is already authorised.
    const accounts = await injected.request({ method: "eth_accounts" }).catch(() => null);
    if (Array.isArray(accounts) && accounts.length === 0) {
      throw new Error("Unlock your AgroTrust wallet on the My wallet page to continue.");
    }
  }
  let provider = new BrowserProvider(injected);
  if ((await provider.getNetwork()).chainId !== 31337n) {
    try { await switchToLocalChain(injected); } catch { /* reported below if the chain is still wrong */ }
    provider = new BrowserProvider(injected);
    if ((await provider.getNetwork()).chainId !== 31337n) {
      throw new Error("Select the local Hardhat network (chain ID 31337, RPC http://127.0.0.1:8545) in your wallet.");
    }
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
  notify("Confirm in your wallet");
  try {
    const tx = await action();
    notify("Pending: " + tx.hash);
    await tx.wait();
    notify("Confirmed: " + tx.hash);
  } catch (error) {
    const rejected = !!error && typeof error === "object" && "code" in error
      && (error.code === "ACTION_REJECTED" || error.code === 4001);
    notify(rejected ? "Rejected in your wallet" : "Failed: " + (error instanceof Error ? error.message : String(error)));
  }
}

export const readContract = (deployment: Deployment) => new Contract(deployment.address, deployment.abi, rpc);
