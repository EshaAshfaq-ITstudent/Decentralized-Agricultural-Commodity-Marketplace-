// Browser wallet discovery (EIP-6963) so any injected wallet works, not only MetaMask:
// Trust Wallet, Coinbase Wallet, Rabby, Brave Wallet, OKX, Phantom (EVM), Rainbow, Zerion and others.
// Wallets announce themselves; we also fall back to the legacy window.ethereum object.
import { useSyncExternalStore } from "react";
import type { Eip1193Provider } from "ethers";

export type Wallet = Eip1193Provider & { on?: (name: string, listener: () => void) => void; removeListener?: (name: string, listener: () => void) => void };
export type DiscoveredWallet = { id: string; name: string; icon?: string; provider: Wallet };

const storageKey = "agrotrust-wallet";
// Optional lock to ONE wallet: set VITE_AGROTRUST_WALLET to its name (for example "Trust Wallet") or its EIP-6963 id
// (for example "com.trustwallet.app"). When set, every other wallet, including MetaMask, is ignored.
const only = (import.meta.env.VITE_AGROTRUST_WALLET as string | undefined)?.trim().toLowerCase();
const allowed = (name: string, id: string) => !only || name.toLowerCase() === only || id.toLowerCase() === only;
const found = new Map<string, DiscoveredWallet>();
const listeners = new Set<() => void>();
let snapshot = "";

type Announcement = CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: Wallet }>;
type Flags = Wallet & { providers?: Wallet[]; isMetaMask?: boolean; isCoinbaseWallet?: boolean; isTrust?: boolean; isTrustWallet?: boolean; isBraveWallet?: boolean; isRabby?: boolean; isOkxWallet?: boolean; isPhantom?: boolean };

function legacyName(p: Flags) {
  if (p.isRabby) return "Rabby";
  if (p.isTrust || p.isTrustWallet) return "Trust Wallet";
  if (p.isCoinbaseWallet) return "Coinbase Wallet";
  if (p.isBraveWallet) return "Brave Wallet";
  if (p.isOkxWallet) return "OKX Wallet";
  if (p.isPhantom) return "Phantom";
  if (p.isMetaMask) return "MetaMask";
  return "Browser wallet";
}

function refresh() {
  const injected = (window as Window & { ethereum?: Flags }).ethereum;
  const legacy = injected ? (Array.isArray(injected.providers) && injected.providers.length ? injected.providers : [injected]) : [];
  legacy.forEach((provider, index) => {
    if ([...found.values()].some((entry) => entry.provider === provider)) return;
    const name = legacyName(provider as Flags);
    if (!allowed(name, "legacy:" + index)) return;
    found.set("legacy:" + index, { id: "legacy:" + index, name, provider });
  });
  const next = [...found.keys()].join("|");
  if (next !== snapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (event) => {
    const { info, provider } = (event as Announcement).detail;
    if (!allowed(info.name, info.rdns || info.uuid)) return;
    for (const [id, entry] of found) if (id.startsWith("legacy:") && entry.provider === provider) found.delete(id);
    found.set(info.rdns || info.uuid, { id: info.rdns || info.uuid, name: info.name, icon: info.icon, provider });
    refresh();
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  refresh();
  // Some wallets inject a moment after page load.
  window.addEventListener("load", () => { window.dispatchEvent(new Event("eip6963:requestProvider")); refresh(); });
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const wallets = () => [...found.values()];

export function selectedWalletId() {
  let saved: string | null = null;
  try { saved = sessionStorage.getItem(storageKey); } catch { /* storage blocked: use the default wallet */ }
  if (saved && found.has(saved)) return saved;
  return wallets()[0]?.id ?? "";
}

export const currentWallet = () => found.get(selectedWalletId());

export function selectWallet(id: string) {
  if (!found.has(id)) return;
  try { sessionStorage.setItem(storageKey, id); } catch { /* keep the in-memory choice only */ }
  listeners.forEach((listener) => listener());
}

/** React hook: re-renders when wallets appear or the chosen wallet changes. Returns the chosen wallet id. */
export function useWalletSelection() {
  useSyncExternalStore(subscribe, () => snapshot);
  const id = useSyncExternalStore(subscribe, selectedWalletId);
  return { id, wallets: wallets(), select: selectWallet };
}
