import { Contract, type InterfaceAbi, type Signer } from "ethers";
import { rpc } from "./chain";
import { signerOrThrow } from "./agroWallet";
import { explain, short } from "./supply";

export type Role = "ADMIN" | "FARMER" | "BUYER" | "INSPECTOR" | "WAREHOUSE" | "CARRIER" | "ARBITRATOR";
export const ROLES: Role[] = ["FARMER", "BUYER", "INSPECTOR", "WAREHOUSE", "CARRIER", "ARBITRATOR"];
export const CROPS = ["WHEAT", "RICE", "MAIZE"] as const;
export const MARKETS = ["Karachi", "Lahore", "Faisalabad"] as const;
export type ListingStatus = "ACTIVE" | "RESERVED" | "SOLD" | "CANCELLED";

export type ListingRow = {
  id: string; batchId: string; seller: string; pricePerKg: number; status: ListingStatus;
  reservedBy: string | null; reservedAt: string | null; listedTx: string; reserveTx: string | null; cancelTx: string | null;
  createdAt: string; updatedAt: string; batch?: CommodityBatch;
};
export type CommodityBatch = {
  id: string; lotRef: string; batchCode: string; seller: string; crop: string; quantityKg: number; grade: number;
  location: string; verified: boolean; certificateHash: string | null; registerTx: string; verifyTx: string | null;
  createdAt: string; updatedAt: string; listings?: ListingRow[];
};
export type ListingPage = { total: number; page: number; pageSize: number; items: ListingRow[] };
export type PricePoint = { date: string; price: number };
export type PriceHistory = { crop: string; market: string; simulated: boolean; points: PricePoint[] };
export type ForecastPoint = { date: string; price: number; low: number; high: number };
export type Forecast = {
  status: "ok"; model_version: string; timestamp: string; crop: string; market: string;
  predictions: ForecastPoint[]; limitations?: string;
} | { status: "unavailable"; message: string };
type Entry = { address: string; abi: InterfaceAbi; block: number };
export type MarketplaceConfig = { chainId: number; fundingWindow: number; contracts: { ParticipantRegistry: Entry; Marketplace: Entry } };

let config: Promise<MarketplaceConfig> | undefined;
export function marketplaceConfig() {
  config ??= fetch(import.meta.env.VITE_AGROTRUST_MARKETPLACE ?? "/local-marketplace.json", { cache: "no-store" }).then(async (response) => {
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Run frontend/scripts/deploy-marketplace.mjs to connect the participant registry and direct marketplace contracts.");
    }
    const value: MarketplaceConfig = await response.json();
    if (value.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
    for (const name of ["ParticipantRegistry", "Marketplace"] as const) {
      if (await rpc.getCode(value.contracts[name].address) === "0x") {
        throw new Error("The " + name + " contract is missing from this chain. Redeploy after restarting Hardhat.");
      }
    }
    return value;
  }).catch((error) => { config = undefined; throw error; });
  return config;
}

export async function marketContracts(runner: Signer | typeof rpc = rpc) {
  const { contracts } = await marketplaceConfig();
  const at = (entry: Entry) => new Contract(entry.address, entry.abi, runner);
  return { registry: at(contracts.ParticipantRegistry), marketplace: at(contracts.Marketplace) };
}

const reasons: Record<string, string> = {
  NotRole: "This wallet does not have the required verified participant role on chain.",
  DuplicateBatch: "This lot reference is already registered on chain.",
  InvalidInput: "The contract rejected these values. Check the crop, quantity, grade and price.",
  UnknownLot: "That lot does not exist on chain.",
  WrongStatus: "The lot is not in the right state for that action. Refresh the list first.",
  NotSeller: "Only the wallet that registered the lot can change its listing.",
  NotVerified: "An authorized inspector must verify the lot before it can be listed.",
  ReservationNotExpired: "The reservation is still inside the funding window and cannot be released yet.",
  SelfReservation: "A seller cannot reserve their own lot.",
  InvalidReceipt: "The lot or listing details are incomplete.",
};
/** Explain a Member 1 contract revert, falling back to the shared wallet/network messages. */
export function explainMarketplace(error: unknown): string {
  const candidate = error as { revert?: { name?: string }; shortMessage?: string; message?: string; code?: string; info?: { error?: { message?: string } } };
  if (candidate?.revert?.name && reasons[candidate.revert.name]) return reasons[candidate.revert.name];
  const message = candidate?.shortMessage || candidate?.message || "";
  const detailed = message + " " + String(candidate?.info?.error?.message ?? "");
  const custom = Object.keys(reasons).find((name) => detailed.includes(name));
  if (custom) return reasons[custom];
  if (candidate?.code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(message)) {
    return "This wallet has no test ETH for gas. Use the local faucet on the Wallet page.";
  }
  const shared = explain(error);
  // Map Metamask/wallet-signed errors from the shared helper if our own mapping missed them.
  return shared;
}

/** Sign and send a marketplace transaction with the unlocked AgroTrust wallet, then wait for confirmation. */
export async function sendMarketplace(run: (signer: Signer) => Promise<{ hash: string; wait: () => Promise<unknown> }>, notify: (message: string) => void) {
  try {
    notify("Signing with your AgroTrust wallet...");
    const tx = await run(signerOrThrow());
    notify("Pending on chain: " + short(tx.hash));
    await tx.wait();
    notify("Confirmed: " + short(tx.hash));
    return tx.hash;
  } catch (error) { throw new Error(explainMarketplace(error)); }
}
