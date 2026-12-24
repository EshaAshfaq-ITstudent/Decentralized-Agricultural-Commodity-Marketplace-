/* One shared feed of real contract events from the local chain, used by the dashboard and section strips. */
import { useEffect, useSyncExternalStore } from "react";
import { Interface, type InterfaceAbi } from "ethers";
import { rpc } from "./chain";

export type ChainEvent = { key: string; contract: string; name: string; block: number; tx: string };
export type Activity = { status: "loading" | "live" | "offline"; block: number; contracts: string[]; events: ChainEvent[] };
type Entry = { address: string; abi: InterfaceAbi; block: number };

const files = [
  import.meta.env.VITE_AGROTRUST_DEPLOYMENT ?? "/local-deployment.json",
  import.meta.env.VITE_AGROTRUST_MARKETPLACE ?? "/local-marketplace.json",
  import.meta.env.VITE_AGROTRUST_SUPPLYCHAIN ?? "/local-supplychain.json",
];
let state: Activity = { status: "loading", block: 0, contracts: [], events: [] };
const listeners = new Set<() => void>();
const publish = (next: Activity) => { state = next; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

let known = new Map<string, { name: string; abi: Interface; block: number }>();
let cursor = -1, cursorHash = "", busy = false;

async function loadContracts() {
  const found = new Map<string, { name: string; abi: Interface; block: number }>();
  for (const file of files) {
    try {
      const response = await fetch(file, { cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) continue;
      const config: { contracts: Record<string, Entry> } = await response.json();
      for (const [name, entry] of Object.entries(config.contracts)) found.set(entry.address.toLowerCase(), { name, abi: new Interface(entry.abi), block: entry.block ?? 0 });
    } catch { /* that module is not deployed */ }
  }
  return found;
}

async function poll() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    const head = await rpc.send("eth_getBlockByNumber", ["latest", false]);
    const latest = Number(head.number);
    // A restarted local node reuses block numbers, so compare the hash of the last block we read.
    if (cursor >= 0) {
      const previous = latest >= cursor ? await rpc.send("eth_getBlockByNumber", ["0x" + cursor.toString(16), false]) : null;
      if (previous?.hash !== cursorHash) { cursor = -1; known = new Map(); publish({ ...state, events: [] }); }
    }
    if (!known.size) { known = await loadContracts(); cursor = -1; }
    let events = cursor < 0 ? [] : state.events;
    if (known.size && latest > cursor) {
      const from = cursor < 0 ? Math.min(...[...known.values()].map((c) => c.block)) : cursor + 1;
      const logs = await rpc.getLogs({ address: [...known.keys()], fromBlock: from, toBlock: latest });
      const fresh = logs.flatMap((log) => {
        const source = known.get(log.address.toLowerCase());
        const parsed = source?.abi.parseLog(log);
        return source && parsed ? [{ key: log.transactionHash + ":" + log.index, contract: source.name, name: parsed.name, block: log.blockNumber, tx: log.transactionHash }] : [];
      }).reverse();
      events = [...fresh, ...events];
      cursor = latest; cursorHash = head.hash;
    }
    publish({ status: "live", block: latest, contracts: [...known.values()].map((c) => c.name), events });
  } catch { publish({ ...state, status: "offline" }); }
  finally { busy = false; }
}

let timer = 0, users = 0;
export function useActivity() {
  useEffect(() => {
    if (users++ === 0) { void poll(); timer = window.setInterval(poll, 4000); }
    return () => { if (--users === 0) window.clearInterval(timer); };
  }, []);
  return useSyncExternalStore(subscribe, () => state);
}

/** "EscrowCreated" reads as "Escrow created". */
export const words = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^(.)(.*)$/, (_, a, b) => a + b.toLowerCase());

export const sections = [
  { title: "Auctions", to: "/auctions", contracts: ["ForwardAuction", "ReverseAuction"], paths: ["/auctions", "/live", "/reverse", "/activity"] },
  { title: "Escrow payments", to: "/payments", contracts: ["Escrow"], paths: ["/payments", "/invoices"] },
  { title: "Disputes", to: "/disputes", contracts: ["DisputeResolution"], paths: ["/disputes"] },
  { title: "Risk review", to: "/risk", contracts: ["Escrow", "DisputeResolution"], paths: ["/risk"] },
  { title: "Certificates", to: "/certificates", contracts: ["QualityCertificate"], paths: ["/certificates", "/inspections", "/quality"] },
  { title: "Marketplace", to: "/market", contracts: ["Marketplace", "ParticipantRegistry"], paths: ["/market", "/my-lots", "/roles"] },
  { title: "Warehouse", to: "/warehouse", contracts: ["WarehouseReceipt"], paths: ["/warehouse"] },
  { title: "Shipments", to: "/shipments", contracts: ["SupplyChain"], paths: ["/shipments", "/passport"] },
];
