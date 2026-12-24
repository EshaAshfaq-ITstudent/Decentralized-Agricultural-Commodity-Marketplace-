import { HDNodeWallet, Wallet, encryptKeystoreJson, formatEther, parseEther } from "ethers";
import { useSyncExternalStore } from "react";
import { rpc } from "./chain";

/**
 * AgroTrust's own in-app wallet (no MetaMask or other extension).
 * - The private key is generated or imported in the browser and never leaves it.
 * - At rest it is stored only as an encrypted keystore (scrypt + AES) under a password the user chooses.
 * - Once unlocked, the key lives in memory only. It locks after 15 idle minutes or on demand.
 * - The API only ever sees signatures: the sign-in message and the transactions broadcast to the node.
 */
const STORE = "agrotrust-own-wallet-v1";
const SESSION = "agrotrust-own-session";
const IDLE_MS = 15 * 60 * 1000;
const SCRYPT = { N: 2 ** 14, r: 8, p: 1 }; // interactive cost; local test-token prototype

type Signer = Wallet | HDNodeWallet;
type Stored = { address: string; keystore: string };
type Session = { token: string; account: string; expiresAt: number };
export type WalletState = { address: string; unlocked: boolean; signedIn: boolean };

let unlocked: Signer | undefined;
let idleTimer: number | undefined;
const listeners = new Set<() => void>();

function stored(): Stored | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(STORE) ?? "null");
    return value && typeof value.address === "string" && typeof value.keystore === "string" ? value : undefined;
  } catch { return undefined; }
}

export function readSession(): Session | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION) ?? "null");
    if (value && typeof value.token === "string" && value.expiresAt > Date.now() && value.account === unlocked?.address.toLowerCase()) return value;
  } catch { /* storage blocked: sign in again */ }
  return undefined;
}

const compute = (): WalletState => ({ address: stored()?.address ?? "", unlocked: !!unlocked, signedIn: !!readSession() });
let snapshot = compute();
function emit() { snapshot = compute(); listeners.forEach((listener) => listener()); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useOwnWallet = () => useSyncExternalStore(subscribe, () => snapshot);
export const isWalletUnlocked = () => !!unlocked;
export const hasStoredWallet = () => !!stored();

function touch() {
  window.clearTimeout(idleTimer);
  if (unlocked) idleTimer = window.setTimeout(lock, IDLE_MS);
}

async function persist(wallet: Signer, password: string) {
  const keystore = await encryptKeystoreJson({ address: wallet.address, privateKey: wallet.privateKey }, password, { scrypt: SCRYPT });
  localStorage.setItem(STORE, JSON.stringify({ address: wallet.address, keystore }));
  unlocked = wallet;
  touch();
  emit();
}

function checkPassword(password: string) {
  if (password.length < 8) throw new Error("Use a password of at least 8 characters.");
}

export async function createWallet(password: string) {
  checkPassword(password);
  await persist(Wallet.createRandom(), password);
}

export async function importPrivateKey(privateKey: string, password: string) {
  checkPassword(password);
  let wallet: Wallet;
  try { wallet = new Wallet(privateKey.trim().startsWith("0x") ? privateKey.trim() : "0x" + privateKey.trim()); }
  catch { throw new Error("That is not a valid private key."); }
  await persist(wallet, password);
}

export async function unlock(password: string) {
  const saved = stored();
  if (!saved) throw new Error("No wallet is stored in this browser.");
  try { unlocked = await Wallet.fromEncryptedJson(saved.keystore, password); }
  catch { throw new Error("Wrong password."); }
  touch();
  emit();
}

export function lock() {
  unlocked = undefined;
  window.clearTimeout(idleTimer);
  try { sessionStorage.removeItem(SESSION); } catch { /* ignore */ }
  emit();
}

export function forgetWallet() {
  lock();
  localStorage.removeItem(STORE);
  emit();
}

export const backupKeystore = () => stored()?.keystore ?? "";

/** The unlocked signer connected to the local node. */
export function signerOrThrow() {
  if (!unlocked) throw new Error("Unlock your AgroTrust wallet first.");
  touch();
  return unlocked.connect(rpc);
}

let signingIn: Promise<Session> | undefined;
/** One sign-in at a time: parallel callers share it (a second challenge would invalidate the first). */
export function ensureSession(): Promise<Session> {
  const existing = readSession();
  if (existing) { touch(); return Promise.resolve(existing); }
  signingIn ??= signIn().finally(() => { signingIn = undefined; });
  return signingIn;
}

async function signIn(): Promise<Session> {
  const wallet = signerOrThrow();
  const call = async (path: string, body: object) => {
    const response = await fetch("/member-api" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.error || "The API is unavailable.");
    return result;
  };
  const { message } = await call("/auth/challenge", { wallet: wallet.address });
  const { token, expiresIn } = await call("/auth/session", { wallet: wallet.address, signature: await wallet.signMessage(message) });
  const session = { token, account: wallet.address.toLowerCase(), expiresAt: Date.now() + expiresIn * 1000 };
  try { sessionStorage.setItem(SESSION, JSON.stringify(session)); } catch { /* keep going in memory only */ }
  emit();
  return session;
}

export function clearSession() {
  try { sessionStorage.removeItem(SESSION); } catch { /* ignore */ }
  emit();
}

export async function balanceOf(address: string) {
  return Number(formatEther(await rpc.getBalance(address)));
}

/** Local development faucet: tops up from Hardhat's unlocked account #0. Refuses any other chain. */
export async function fundFromLocalFaucet(address: string) {
  if ((await rpc.getNetwork()).chainId !== 31337n) throw new Error("The faucet only works on the local chain 31337.");
  const faucet = await rpc.getSigner(0);
  await (await faucet.sendTransaction({ to: address, value: parseEther("10") })).wait();
}

// ---- Development shortcuts (stripped from production builds) -------------------------------
export const DEV_ROLES = import.meta.env.DEV
  ? [{ index: 7, label: "Warehouse manager" }, { index: 8, label: "Carrier" }, { index: 9, label: "Second carrier" },
     { index: 3, label: "Farmer" }, { index: 4, label: "Buyer" }]
  : [];

/** Imports one of Hardhat's public test accounts. Local chain only: these keys are known to everyone. */
export async function importDevAccount(index: number, password: string) {
  if (!import.meta.env.DEV) throw new Error("Development accounts are not available in production builds.");
  const node = HDNodeWallet.fromPhrase("test test test test test test test test test test test junk", undefined, `m/44'/60'/0'/0/${index}`);
  await persist(new Wallet(node.privateKey), password);
}
