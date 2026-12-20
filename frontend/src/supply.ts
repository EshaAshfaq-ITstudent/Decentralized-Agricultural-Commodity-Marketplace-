import { Contract, id, type InterfaceAbi, type Signer } from "ethers";
import { rpc } from "./chain";
import { clearSession, ensureSession, signerOrThrow } from "./agroWallet";

export type ShipmentStatus = "ASSIGNED" | "COLLECTED" | "IN_TRANSIT" | "DELIVERED" | "ACCEPTED" | "DISPUTED";
export type ReceiptStatus = "NONE" | "ACTIVE" | "RESERVED" | "REDEEMED";
export type Lot = { id: string; lotRef: string; commodity: string; location: string; depositor: string; quantityKg: number; availableKg: number; receiptId: string | null; receiptTx: string | null; createdAt: string };
export type CustodyEvent = { id: string; kind: string; detail: string | null; actor: string; counterparty: string | null; ref: string | null; transactionHash: string; logIndex: number; createdAt: string };
export type ShipmentRow = { id: string; chainShipmentId: string; orderRef: string; lotRef: string; receiptId: string; buyer: string; carrier: string; custodian: string | null; status: ShipmentStatus; proofHash: string | null; createdAt: string; events?: CustodyEvent[] };
export type Ledger = { lot: Lot; movements: { id: string; kind: "DEPOSIT" | "WITHDRAWAL"; quantityKg: number; actor: string; note: string | null; createdAt: string }[]; balanceKg: number; reconciled: boolean };
export type Passport = { lotRef: string; commodity: string | null; receipt: { id: string; status: ReceiptStatus; issuedAt: number } | null;
  certificate: { id: string; valid: boolean; revoked: boolean; issuedAt: number; expiresAt: number; reportHash: string; registry: string; chainId: number } | null;
  shipment: { status: ShipmentStatus; proofRecorded: boolean } | null; custody: { kind: string; detail: string | null; at: string; transactionHash: string }[];
  verification: { certificateValid: boolean; receiptOnChain: boolean; custodyEvents: number }; notice: string };
export type Prediction = { status: string; model_version: string; timestamp: string; delay_probability: number; delay_predicted: boolean; risk_level: "low" | "medium" | "high";
  planned_hours: number; estimated_hours: number; estimated_hours_p10: number; estimated_hours_p90: number; data_note: string; limitations: string };
type Entry = { address: string; abi: InterfaceAbi; block: number };
export type SupplyConfig = { chainId: number; contracts: { WarehouseReceipt: Entry; SupplyChain: Entry; MockEscrowStatus?: Entry } };

export const STEPS: ShipmentStatus[] = ["ASSIGNED", "COLLECTED", "IN_TRANSIT", "DELIVERED", "ACCEPTED"];
export const label = (value: string) => value.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const short = (value: string, head = 8, tail = 6) => value.length > head + tail + 3 ? value.slice(0, head) + "..." + value.slice(-tail) : value;
export const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** Lot and order references: a 32-byte hex value is used as is, any other text is Keccak-256 hashed (same rule as the auction pages). */
export const toRef = (input: string) => /^0x[0-9a-fA-F]{64}$/.test(input.trim()) ? input.trim().toLowerCase() : id(input.trim());

let config: Promise<SupplyConfig> | undefined;
export function supplyConfig() {
  config ??= fetch(import.meta.env.VITE_AGROTRUST_SUPPLYCHAIN ?? "/local-supplychain.json", { cache: "no-store" }).then(async (response) => {
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Run frontend/scripts/deploy-supplychain.mjs to connect the warehouse and shipment contracts.");
    const value: SupplyConfig = await response.json();
    if (value.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
    if (await rpc.getCode(value.contracts.SupplyChain.address) === "0x") throw new Error("The supply chain contracts are missing from this chain. Redeploy after restarting Hardhat.");
    return value;
  }).catch((error) => { config = undefined; throw error; });
  return config;
}

export async function contracts(runner: Signer | typeof rpc = rpc) {
  const { contracts: c } = await supplyConfig();
  const at = (entry: Entry) => new Contract(entry.address, entry.abi, runner);
  return { receipts: at(c.WarehouseReceipt), supply: at(c.SupplyChain), escrow: c.MockEscrowStatus ? at(c.MockEscrowStatus) : undefined };
}

const reasons: Record<string, string> = {
  Unauthorized: "This wallet is not authorized for that action.",
  InvalidReceipt: "The receipt data is incomplete or the receipt does not exist.",
  InvalidCertificate: "The quality certificate is missing, expired, revoked or belongs to another lot.",
  LotAlreadyReceipted: "This lot already has a warehouse receipt.",
  WrongStatus: "The receipt is not in the right state for that action.",
  NotTransferable: "A reserved or redeemed receipt cannot be transferred.",
  InvalidShipment: "The shipment details are incomplete or not allowed.",
  OrderNotFunded: "The order's escrow is not funded yet, so it cannot be dispatched.",
  ReceiptNotReserved: "Reserve the receipt for this order before creating the shipment.",
  ShipmentExists: "This order already has a shipment.",
  InvalidTransition: "That step is not allowed in the shipment's current state.",
  CustodyPending: "Finish the pending custody hand-over first.",
  NoPendingCustody: "There is no custody hand-over waiting to be accepted.",
};
export function explain(error: unknown): string {
  const e = error as { revert?: { name?: string }; shortMessage?: string; message?: string; code?: string };
  if (e?.revert?.name && reasons[e.revert.name]) return reasons[e.revert.name];
  if (e?.code === "INSUFFICIENT_FUNDS") return "This wallet has no test ETH for gas. Use the local faucet on the Wallet page.";
  return e?.shortMessage || e?.message || String(error);
}

/** Send a transaction signed by the in-app wallet and wait for confirmation. Returns the transaction hash. */
export async function send(run: (signer: Signer) => Promise<{ hash: string; wait: () => Promise<unknown> }>, notify: (message: string) => void) {
  try {
    notify("Signing with your AgroTrust wallet...");
    const tx = await run(signerOrThrow());
    notify("Pending on chain: " + short(tx.hash));
    await tx.wait();
    notify("Confirmed: " + short(tx.hash));
    return tx.hash;
  } catch (error) { throw new Error(explain(error)); }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; file?: File; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.auth !== false) headers.Authorization = "Bearer " + (await ensureSession()).token;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.file) headers["Content-Type"] = init.file.type;
  const response = await fetch("/member-api" + path, { method: init.method ?? "GET", headers,
    body: init.file ?? (init.body === undefined ? undefined : JSON.stringify(init.body)) });
  const result = await response.json().catch(() => null);
  if (response.status === 401 && init.auth !== false) clearSession();
  if (!response.ok || result === null) throw new Error(result?.error || "The AgroTrust API is unavailable.");
  return result as T;
}
