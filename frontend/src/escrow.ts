import { Contract, ZeroAddress, formatEther } from "ethers";
import { rpc, type Deployment } from "./chain";

export const STATUS = ["None", "Created", "Funded", "Delivered", "Disputed", "Released", "Refunded", "Cancelled", "Resolved"] as const;
export type StatusName = (typeof STATUS)[number];

export type EscrowOrder = {
  id: bigint; buyer: string; seller: string; price: bigint; lotRef: string; source: string; sourceId: bigint;
  fundingDeadline: number; deliveryDeadline: number; acceptanceWindow: number; acceptanceDeadline: number; status: StatusName; createdAt: number;
};
export type EscrowContracts = { Escrow: Deployment; DisputeResolution: Deployment; ForwardAuction: Deployment; ReverseAuction: Deployment };

export async function escrowContracts(): Promise<EscrowContracts> {
  const response = await fetch(import.meta.env.VITE_AGROTRUST_DEPLOYMENT ?? "/local-deployment.json", { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Run the local deployment script to connect the escrow contracts.");
  const config = await response.json();
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337.");
  if (!config.contracts.Escrow || !config.contracts.DisputeResolution) throw new Error("Escrow contracts are missing. Redeploy with the current deployment script.");
  if (await rpc.getCode(config.contracts.Escrow.address) === "0x") throw new Error("Local contracts are missing. Redeploy after restarting Hardhat.");
  return config.contracts;
}

export const escrowReader = (c: EscrowContracts) => new Contract(c.Escrow.address, c.Escrow.abi, rpc);
export const disputeReader = (c: EscrowContracts) => new Contract(c.DisputeResolution.address, c.DisputeResolution.abi, rpc);

export function normalize(id: bigint, o: Record<string, unknown> & { status: bigint }, createdAt = 0): EscrowOrder {
  const raw = o as unknown as { buyer: string; seller: string; price: bigint; lotRef: string; source: string; sourceId: bigint;
    fundingDeadline: bigint; deliveryDeadline: bigint; acceptanceWindow: bigint; acceptanceDeadline: bigint; status: bigint };
  return { id, buyer: raw.buyer, seller: raw.seller, price: raw.price, lotRef: raw.lotRef, source: raw.source === ZeroAddress ? "" : raw.source,
    sourceId: raw.sourceId, fundingDeadline: Number(raw.fundingDeadline), deliveryDeadline: Number(raw.deliveryDeadline),
    acceptanceWindow: Number(raw.acceptanceWindow), acceptanceDeadline: Number(raw.acceptanceDeadline), status: STATUS[Number(raw.status)], createdAt };
}

export async function loadOrder(c: EscrowContracts, id: bigint, createdAt?: number): Promise<EscrowOrder | undefined> {
  const escrow = escrowReader(c);
  try {
    const raw = await escrow.getOrder(id);
    let created = createdAt;
    if (created === undefined) {
      const [log] = await escrow.queryFilter(escrow.filters.EscrowCreated(id), c.Escrow.block);
      created = log ? await timeOfBlock(log.blockNumber) : 0;
    }
    return normalize(id, raw, created);
  } catch { return undefined; }
}

type CreatedLog = { blockNumber: number; args?: unknown[] };
async function ordersFromLogs(c: EscrowContracts, logs: CreatedLog[], limit: number): Promise<EscrowOrder[]> {
  const unique = new Map<string, CreatedLog>();
  for (const log of logs) { const id = log.args?.[0] as bigint | undefined; if (id !== undefined && id > 0n) unique.set(id.toString(), log); }
  const newest = [...unique.entries()].sort((a, b) => (BigInt(a[0]) < BigInt(b[0]) ? 1 : -1)).slice(0, limit);
  const orders = await Promise.all(newest.map(async ([id, log]) => loadOrder(c, BigInt(id), await timeOfBlock(log.blockNumber))));
  return orders.filter((order): order is EscrowOrder => !!order);
}

/** Orders where the wallet is buyer or seller, newest first. Reads chain events, so nothing is duplicated off-chain. */
export async function loadMyOrders(c: EscrowContracts, account: string): Promise<EscrowOrder[]> {
  const escrow = escrowReader(c);
  const [asBuyer, asSeller] = await Promise.all([
    escrow.queryFilter(escrow.filters.EscrowCreated(null, account), c.Escrow.block),
    escrow.queryFilter(escrow.filters.EscrowCreated(null, null, account), c.Escrow.block),
  ]);
  return ordersFromLogs(c, [...asBuyer, ...asSeller] as unknown as CreatedLog[], 200);
}

/** The newest orders on the platform. Reporters and arbitrators need these because they are not buyers or sellers. */
export async function loadAllOrders(c: EscrowContracts, limit = 100): Promise<EscrowOrder[]> {
  const escrow = escrowReader(c);
  return ordersFromLogs(c, await escrow.queryFilter(escrow.filters.EscrowCreated(), c.Escrow.block) as unknown as CreatedLog[], limit);
}

export async function chainNow(): Promise<number> {
  const block = await rpc.getBlock("latest");
  if (!block) throw new Error("Could not read chain time.");
  return block.timestamp;
}

export const sameAddress = (a: string, b: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
export { shortAddress } from "./payments-view.mjs";
import { shortAddress } from "./payments-view.mjs";
export const formatTime = (seconds: number) => seconds ? new Date(seconds * 1000).toLocaleString() : "-";

// ---------------------------------------------------------------------------- history and disputes (live views)

export type Dispute = { openedBy: string; openedAt: bigint; resolvedAt: bigint; status: bigint; openingEvidenceHash: string; decisionEvidenceHash: string; buyerAmount: bigint; sellerAmount: bigint; arbitrator: string; evidenceCount: number };
export type OrderEvent = { orderId: bigint; name: string; label: string; detail: string; blockNumber: number; logIndex: number; time: number; txHash: string };

const blockTimes = new Map<number, number>();
async function timeOfBlock(blockNumber: number): Promise<number> {
  const cached = blockTimes.get(blockNumber);
  if (cached !== undefined) return cached;
  const block = await rpc.getBlock(blockNumber);
  const stamp = block?.timestamp ?? 0;
  blockTimes.set(blockNumber, stamp);
  return stamp;
}

const ESCROW_EVENTS = ["EscrowCreated", "EscrowFunded", "DeliveryReported", "FundsReleased", "FundsRefunded", "EscrowCancelled", "DisputeFrozen", "DisputeSettled"] as const;
const DISPUTE_EVENTS = ["DisputeOpened", "EvidenceSubmitted", "DisputeResolved"] as const;

function describe(name: string, a: Record<string, unknown>): { label: string; detail: string } {
  const eth = (value: unknown) => formatEther(value as bigint) + " ETH";
  const who = (value: unknown) => shortAddress(String(value));
  switch (name) {
    case "EscrowCreated": return { label: "Order created", detail: "Price " + eth(a.price) };
    case "EscrowFunded": return { label: "Escrow funded", detail: eth(a.amount) + " locked by " + who(a.buyer) };
    case "DeliveryReported": return { label: "Delivery recorded", detail: "Reported by " + who(a.reporter) };
    case "FundsReleased": return { label: "Payment released", detail: eth(a.amount) + " credited to the seller" };
    case "FundsRefunded": return { label: "Refund credited", detail: eth(a.amount) + " credited to the buyer" };
    case "EscrowCancelled": return { label: "Order cancelled", detail: "Cancelled by " + who(a.actor) };
    case "DisputeFrozen": return { label: "Escrow frozen", detail: "Settlement paused for dispute" };
    case "DisputeSettled": return { label: "Dispute settled", detail: "Buyer " + eth(a.buyerAmount) + ", seller " + eth(a.sellerAmount) };
    case "DisputeOpened": return { label: "Dispute opened", detail: "Opened by " + who(a.openedBy) };
    case "EvidenceSubmitted": return { label: "Evidence added", detail: "From " + who(a.submitter) + " (item " + String(a.index) + ")" };
    case "DisputeResolved": return { label: "Arbitrator decided", detail: "Buyer " + eth(a.buyerAmount) + ", seller " + eth(a.sellerAmount) };
    default: return { label: name, detail: "" };
  }
}

async function collect(c: EscrowContracts, orderId?: bigint, only?: Set<string>): Promise<OrderEvent[]> {
  const escrow = escrowReader(c);
  const disputes = disputeReader(c);
  const jobs = [
    ...ESCROW_EVENTS.map((name) => ({ contract: escrow, name, from: c.Escrow.block })),
    ...DISPUTE_EVENTS.map((name) => ({ contract: disputes, name, from: c.DisputeResolution.block })),
  ];
  const groups = await Promise.all(jobs.map(async ({ contract, name, from }) => {
    const filter = contract.filters[name](...(orderId === undefined ? [] : [orderId]));
    const logs = await contract.queryFilter(filter, from);
    return logs.flatMap((log) => {
      const args = (log as unknown as { args?: Record<string, unknown> & unknown[] }).args;
      if (!args) return [];
      const id = args[0] as bigint;
      if (only && !only.has(id.toString())) return [];
      const named = Object.fromEntries(contract.interface.getEvent(name)!.inputs.map((input, index) => [input.name, args[index]]));
      return [{ orderId: id, name, ...describe(name, named), blockNumber: log.blockNumber, logIndex: log.index, time: 0, txHash: log.transactionHash }];
    });
  }));
  const events = groups.flat();
  await Promise.all(events.map(async (event) => { event.time = await timeOfBlock(event.blockNumber); }));
  return events.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
}

/** Full on-chain history of one order (oldest first). */
export const loadOrderEvents = (c: EscrowContracts, orderId: bigint) => collect(c, orderId);

/** Newest events across the given orders (newest first). */
export async function loadActivity(c: EscrowContracts, orderIds: bigint[], limit = 12): Promise<OrderEvent[]> {
  if (!orderIds.length) return [];
  const all = await collect(c, undefined, new Set(orderIds.map(String)));
  return all.reverse().slice(0, limit);
}

/** Every dispute that has been opened, newest first, with its order. */
export async function loadDisputes(c: EscrowContracts): Promise<{ order: EscrowOrder; dispute: Dispute }[]> {
  const reader = disputeReader(c);
  const logs = await reader.queryFilter(reader.filters.DisputeOpened(), c.DisputeResolution.block);
  const ids = [...new Set(logs.map((log) => (log as unknown as { args?: unknown[] }).args?.[0] as bigint))].filter((id) => id !== undefined);
  const rows = await Promise.all(ids.map(async (id) => {
    const [order, dispute] = await Promise.all([loadOrder(c, id), reader.getDispute(id) as Promise<Dispute>]);
    return order ? { order, dispute } : undefined;
  }));
  return rows.filter((row): row is { order: EscrowOrder; dispute: Dispute } => !!row).sort((a, b) => Number(b.dispute.openedAt - a.dispute.openedAt));
}
