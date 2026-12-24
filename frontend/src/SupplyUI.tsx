import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Check, Copy, Download, Droplets, KeyRound, Lock, ShieldCheck, Trash2, Wallet as WalletIcon } from "lucide-react";
import "./supply.css";
import { rpc } from "./chain";
import { ConfirmAction } from "./ConfirmAction";
import { DEV_ROLES, backupKeystore, balanceOf, createWallet, forgetWallet, fundFromLocalFaucet, importDevAccount, importPrivateKey, lock, unlock, useOwnWallet } from "./agroWallet";
import { ChainPulse, Sparkline } from "./LiveKit";
import { STEPS, label, short, type CustodyEvent, type ShipmentStatus } from "./supply";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const hidden: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" };
const delay = (i: number) => ({ "--i": i } as CSSProperties);
export { delay };

/** Number that eases from its previous value to the new one. */
export function CountUp({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const [shown, setShown] = useState(reduced() ? value : 0);
  const from = useRef(reduced() ? value : 0);
  useEffect(() => {
    if (reduced()) { setShown(value); from.current = value; return; }
    const begin = from.current, start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      const next = begin + (value - begin) * (1 - Math.pow(1 - t, 3));
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</>;
}

/** Identifier that "decrypts" into place. The full value stays available to assistive technology and as a tooltip. */
export function HashText({ value, compact = false }: { value: string; compact?: boolean }) {
  const target = compact ? short(value) : value;
  const [text, setText] = useState(target);
  useEffect(() => {
    if (reduced()) { setText(target); return; }
    const start = performance.now();
    let frame = 0;
    const run = (now: number) => {
      const t = Math.min(1, (now - start) / 800);
      const fixed = Math.floor(target.length * t);
      setText(t >= 1 ? target : target.slice(0, fixed) + Array.from(target.slice(fixed), (c) => /[0-9a-f]/i.test(c) ? "0123456789abcdef"[Math.floor(Math.random() * 16)] : c).join(""));
      if (t < 1) frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return <span className="sc-mono" title={value} style={{ overflowWrap: "anywhere" }}><span aria-hidden="true">{text}</span><span style={hidden}>{value}</span></span>;
}

const tones: Record<string, string> = { ACTIVE: "ok", RESERVED: "warn", REDEEMED: "idle", NONE: "idle", ASSIGNED: "info", COLLECTED: "info",
  IN_TRANSIT: "warn", DELIVERED: "warn", ACCEPTED: "ok", DISPUTED: "bad", REQUESTED: "info", APPROVED: "ok", REJECTED: "bad", CERTIFIED: "ok" };
export const StatusPill = ({ status }: { status: string }) =>
  <span className="sc-pill" data-tone={tones[status] ?? "idle"} data-live={status === "IN_TRANSIT" || status === "ASSIGNED"}>{label(status)}</span>;

export function Hero({ kicker, title, children, tone = "ok" }: { kicker: string; title: string; children?: ReactNode; tone?: "ok" | "warn" | "bad" | "off" }) {
  return <header className="sc-hero"><div><p className="sc-live"><span className="sc-dot" data-tone={tone} aria-hidden="true" />{kicker}</p><h2>{title}</h2></div><div className="sc-hero-side"><LiveClock /><ChainPulse />{children}</div></header>;
}

type KpiItem = { label: string; value: number; decimals?: number; suffix?: string };
/** KPI tiles that remember their own history: change since the last refresh plus a trend line. */
export function Kpis({ items, ready = true }: { items: KpiItem[]; ready?: boolean }) {
  const history = useRef<Record<string, number[]>>({});
  const [, bump] = useState(0);
  const signature = items.map((item) => item.value).join(",");
  useEffect(() => {
    if (!ready) return;
    items.forEach((item) => {
      const list = (history.current[item.label] ??= []);
      if (list[list.length - 1] !== item.value) { list.push(item.value); if (list.length > 16) list.shift(); }
    });
    bump((n) => n + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready]);
  return <div className="sc-kpis" role="list">{items.map((item, i) => {
    const list = history.current[item.label] ?? [];
    const delta = list.length > 1 ? list[list.length - 1] - list[list.length - 2] : 0;
    return <div role="listitem" className="sc-kpi" style={delay(i)} key={item.label}>
      <small>{item.label}</small><strong><CountUp value={item.value} decimals={item.decimals} suffix={item.suffix} /></strong>
      <span className="sc-kpi-foot">{delta !== 0 ? <em className="sc-delta" key={list.length} data-dir={delta > 0 ? "up" : "down"}>{delta > 0 ? "\u25B2 +" : "\u25BC "}{delta.toLocaleString(undefined, { maximumFractionDigits: item.decimals ?? 0 })}{item.suffix ?? ""}</em> : <span className="sc-muted">no change</span>}
        <Sparkline values={list} width={64} height={18} /></span></div>; })}</div>;
}

export function Notice({ message, clear }: { message: string; clear: () => void }) {
  const latest = useRef(clear);
  latest.current = clear;
  useEffect(() => { if (!message) return; const t = window.setTimeout(() => latest.current(), 9000); return () => window.clearTimeout(t); }, [message]);
  return message ? <p className="sc-toast" role="status" key={message}><span className="sc-toast-bar" aria-hidden="true" />{message}</p> : null;
}

export function CopyButton({ text, name = "value" }: { text: string; name?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="secondary" style={{ minHeight: "2rem", padding: ".2rem .5rem" }} aria-label={"Copy " + name} onClick={() => {
    void navigator.clipboard.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500); }).catch(() => {});
  }}>{done ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}</button>;
}

/** Animated shipment lifecycle: Assigned > Collected > In transit > Delivered > Accepted (a dispute turns the last node red). */
export function StepTimeline({ status }: { status: ShipmentStatus }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); const frame = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(frame); }, [status]);
  const disputed = status === "DISPUTED";
  const current = disputed ? STEPS.indexOf("DELIVERED") : STEPS.indexOf(status);
  return <ol className="sc-steps" aria-label={"Shipment progress: " + label(status)}>{STEPS.map((step, i) => {
    const bad = disputed && i === STEPS.length - 1;
    const state = !ready ? "todo" : bad ? "bad" : i < current || status === "ACCEPTED" ? "done" : i === current + (disputed ? 1 : 0) ? "current" : "todo";
    return <li className="sc-step" style={delay(i)} data-state={disputed && i === current ? "done" : state} key={step}>
      <span className="sc-node" aria-hidden="true">{state === "done" ? <Check size={14} /> : bad ? "!" : i + 1}</span>{bad ? "Disputed" : label(step)}</li>;
  })}</ol>;
}

/** Checkpoint route drawn from RECORDED events only. It is not live GPS. */
export function RouteMap({ events }: { events: CustodyEvent[] }) {
  const points = events.filter((e) => e.kind === "CHECKPOINT").slice(-8);
  if (!points.length) return <p className="sc-empty">No checkpoints recorded yet.</p>;
  const x = (i: number) => points.length === 1 ? 320 : 50 + (540 * i) / (points.length - 1);
  const y = (i: number) => 62 + (i % 2 ? -22 : 22);
  const path = points.map((_, i) => i === 0 ? `M${x(0)} ${y(0)}` : `C${(x(i - 1) + x(i)) / 2} ${y(i - 1)} ${(x(i - 1) + x(i)) / 2} ${y(i)} ${x(i)} ${y(i)}`).join(" ");
  return <svg className="sc-map" viewBox="0 0 640 130" role="img" aria-label={`Route with ${points.length} recorded checkpoints`}>
    <path className="sc-route-base" d={path} />{points.length > 1 && <path className="sc-route" d={path} />}
    {points.map((p, i) => <g key={p.id}>
      <circle className="sc-pin" data-last={i === points.length - 1} cx={x(i)} cy={y(i)} r="7" />
      <text x={x(i)} y={y(i) + (i % 2 ? -14 : 24)} textAnchor="middle">{label(p.detail ?? "Checkpoint")}</text>
      <text x={x(i)} y={y(i) + (i % 2 ? -26 : 36)} textAnchor="middle">{new Date(p.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</text></g>)}
  </svg>;
}

export function RiskGauge({ probability, level }: { probability: number; level: "low" | "medium" | "high" }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); const frame = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(frame); }, [probability]);
  const percent = Math.round(probability * 100);
  const color = level === "high" ? "var(--error)" : level === "medium" ? "var(--warning)" : "var(--success)";
  return <svg className="sc-gauge" viewBox="0 0 200 120" role="img" aria-label={`Delay probability ${percent} percent, ${level} risk`}>
    <path className="track" d="M20 100 A80 80 0 0 1 180 100" pathLength={100} strokeDasharray="100 100" />
    <path className="value" d="M20 100 A80 80 0 0 1 180 100" pathLength={100} strokeDasharray="100 100" strokeDashoffset={ready ? 100 - percent : 100} style={{ stroke: color }} />
    <text x="100" y="92">{percent}%</text></svg>;
}

// ---- Own wallet panel (no MetaMask) ------------------------------------------------------------

export function WalletPanel() {
  const wallet = useOwnWallet();
  const [mode, setMode] = useState<"create" | "import" | "dev">("create");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [key, setKey] = useState("");
  const [role, setRole] = useState(DEV_ROLES[0]?.index ?? 0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [balance, setBalance] = useState<number>();
  const [trend, setTrend] = useState<number[]>([]);
  const [network, setNetwork] = useState<"checking" | "ok" | "wrong" | "offline">("checking");
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let live = true;
    const check = () => {
      void rpc.getNetwork().then(({ chainId }) => { if (live) setNetwork(chainId === 31337n ? "ok" : "wrong"); }).catch(() => { if (live) setNetwork("offline"); });
      if (wallet.address) void balanceOf(wallet.address).then((b) => { if (live) { setBalance(b); setTrend((t) => [...t, b].slice(-20)); } }).catch(() => {});
    };
    check();
    const timer = window.setInterval(check, 6000);
    return () => { live = false; window.clearInterval(timer); };
  }, [wallet.address]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError("");
    try { await action(); setPassword(""); setConfirm(""); setKey(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (!wallet.address) {
        if (mode !== "import" && mode !== "dev" && password !== confirm) throw new Error("The two passwords do not match.");
        if (mode === "create") await createWallet(password);
        else if (mode === "import") await importPrivateKey(key, password);
        else await importDevAccount(role, password);
      } else await unlock(password);
    });
  }
  function backup() {
    const url = URL.createObjectURL(new Blob([backupKeystore()], { type: "application/json" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "agrotrust-wallet-keystore.json" });
    link.click();
    URL.revokeObjectURL(url);
  }

  const netTone = network === "ok" ? "ok" : network === "checking" ? "warn" : "bad";
  return <section className="sc-panel sc-wallet" aria-labelledby="wallet-title">
    <header><p className="sc-live"><span className="sc-dot" data-tone={netTone} aria-hidden="true" />{network === "ok" ? "Local chain 31337 connected" : network === "wrong" ? "Wrong network" : network === "offline" ? "Local node offline" : "Checking network"}</p>
      <h2 id="wallet-title"><WalletIcon size={20} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />AgroTrust wallet</h2></header>
    <p className="sc-note">Your key is created and kept in this browser, encrypted with your password. AgroTrust needs no browser extension and never sees your key, only signed messages and transactions. This is a prototype wallet for test tokens: never put real funds in it.</p>
    {network === "offline" && <p className="sc-note" data-tone="bad" role="alert">The local blockchain node is not reachable at http://127.0.0.1:8545, so balances and transactions are paused. You can still create or unlock your wallet in this browser; start Hardhat before sending transactions.</p>}
    {network === "wrong" && <p className="sc-note" data-tone="warn" role="alert">The node on port 8545 is not chain 31337. Transactions are disabled.</p>}

    {wallet.unlocked ? <>
      <div className="sc-actions" style={{ alignItems: "center" }}><span className="sc-address"><ShieldCheck size={16} aria-hidden="true" />{wallet.address}<CopyButton text={wallet.address} name="address" /></span><span className="sc-pill" data-tone="ok" data-live="true">Unlocked</span></div>
      <p>Balance <strong className="sc-mono">{balance === undefined ? "..." : <CountUp value={balance} decimals={4} />} test ETH</strong> <Sparkline values={trend} width={110} height={24} label="Balance trend since this page opened" /> <small className="sc-muted">live, every 6 s</small></p>
      <div className="sc-actions">
        <button className="secondary sc-btn" disabled={busy || network !== "ok"} onClick={() => void run(async () => { await fundFromLocalFaucet(wallet.address); setBalance(await balanceOf(wallet.address)); })}><Droplets size={16} aria-hidden="true" /> Get 10 test ETH (local faucet)</button>
        <button className="secondary sc-btn" onClick={lock}><Lock size={16} aria-hidden="true" /> Lock</button>
        <button className="secondary sc-btn" onClick={backup}><Download size={16} aria-hidden="true" /> Back up encrypted keystore</button>
        <button className="secondary sc-btn" onClick={() => setRemoving(true)}><Trash2 size={16} aria-hidden="true" /> Remove from this browser</button>
      </div></> :
    <form className="sc-form" onSubmit={submit}>
      {wallet.address ? <><p>Wallet <span className="sc-mono" style={{ overflowWrap: "anywhere" }}>{wallet.address}</span> is locked.</p>
        <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="primary sc-btn" disabled={busy}><KeyRound size={16} aria-hidden="true" /> {busy ? "Unlocking..." : "Unlock wallet"}</button></> :
      <><div className="sc-tabs" role="group" aria-label="Wallet setup">
        <button type="button" aria-pressed={mode === "create"} onClick={() => setMode("create")}>Create new</button>
        <button type="button" aria-pressed={mode === "import"} onClick={() => setMode("import")}>Import key</button>
        {DEV_ROLES.length > 0 && <button type="button" aria-pressed={mode === "dev"} onClick={() => setMode("dev")}>Local test role</button>}</div>
        {mode === "import" && <label>Private key<input type="password" autoComplete="off" spellCheck={false} required value={key} onChange={(e) => setKey(e.target.value)} placeholder="0x..." /></label>}
        {mode === "dev" && <label>Local test role (public Hardhat account, local chain only)<select value={role} onChange={(e) => setRole(Number(e.target.value))}>{DEV_ROLES.map((r) => <option key={r.index} value={r.index}>{r.label}</option>)}</select></label>}
        <label>Choose a password (8+ characters)<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {mode === "create" && <label>Repeat password<input type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>}
        <button className="primary sc-btn" disabled={busy}><KeyRound size={16} aria-hidden="true" /> {busy ? "Encrypting..." : mode === "create" ? "Create wallet" : "Import wallet"}</button>
        {mode === "create" && <p className="sc-note" data-tone="warn">If you forget the password or clear browser data the wallet cannot be recovered. Use "Back up encrypted keystore" after creating it.</p>}</>}
    </form>}
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}
    {removing && <ConfirmAction title="Remove wallet from this browser" confirmLabel="Remove wallet" cancel={() => setRemoving(false)} confirm={() => { setRemoving(false); forgetWallet(); }}>
      This deletes the encrypted key from this browser. Without a backup of the keystore or your private key the wallet and anything it controls are lost.</ConfirmAction>}
  </section>;
}

/** Shows the wallet panel until the wallet is unlocked, then the page. */
export function WalletGate({ children, reason }: { children: ReactNode; reason: string }) {
  const wallet = useOwnWallet();
  return wallet.unlocked ? <>{children}</> : <div className="sc-split"><section className="sc-panel"><h2>Unlock your wallet to continue</h2><p className="sc-muted">{reason}</p></section><WalletPanel /></div>;
}

export function WalletPage() {
  return <ScPage><Hero kicker="Self-custody" title="Your AgroTrust wallet" />
    <div className="sc-split"><section className="sc-panel"><h2>How it works</h2>
      <ul className="sc-form" style={{ listStyle: "disc", paddingLeft: "1.1rem" }}>
        <li>The wallet is built into AgroTrust. No MetaMask or other extension is involved.</li>
        <li>Your private key is created in this browser and stored only as an encrypted keystore.</li>
        <li>Unlocking keeps the key in memory until you lock it or 15 minutes pass without activity.</li>
        <li>Signing in to the API signs a one-time message. The server never receives your key.</li>
        <li>Every contract action asks you to confirm before it is signed and sent.</li></ul></section><WalletPanel /></div></ScPage>;
}

// ---- Motion layer: scroll reveal, cursor spotlight, button ripple, live clock ------------------------

/** Wrap a supply-chain page. Adds scroll-reveal, a cursor spotlight on cards and a ripple on buttons, no libraries. */
export function ScPage({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || reduced()) return;
    const seen = new WeakSet<Element>();
    const io = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.setAttribute("data-in", "true"); io.unobserve(entry.target); }
    }), { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
    const scan = () => el.querySelectorAll(".sc-panel, .sc-kpis, .sc-note").forEach((node) => {
      if (seen.has(node)) return;
      seen.add(node); node.setAttribute("data-reveal", "true"); io.observe(node);
    });
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(el, { childList: true, subtree: true });
    const move = (event: PointerEvent) => {
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(".sc-panel, .sc-kpi");
      if (!card) return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--mx", event.clientX - box.left + "px");
      card.style.setProperty("--my", event.clientY - box.top + "px");
    };
    const click = (event: MouseEvent) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLElement>(".sc-btn");
      if (!button || (button as HTMLButtonElement).disabled) return;
      const box = button.getBoundingClientRect();
      const ripple = document.createElement("span");
      ripple.className = "sc-ripple";
      ripple.style.left = event.clientX - box.left + "px";
      ripple.style.top = event.clientY - box.top + "px";
      button.appendChild(ripple);
      window.setTimeout(() => ripple.remove(), 650);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("click", click);
    return () => { io.disconnect(); mo.disconnect(); el.removeEventListener("pointermove", move); el.removeEventListener("click", click); };
  }, []);
  return <div className="sc" ref={root}>{children}</div>;
}

/** Ticking clock for the hero strip. Purely presentational. */
export function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t); }, []);
  return <span className="sc-clock sc-mono" aria-hidden="true">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>;
}

/** Thin ring that restarts each time data is refreshed, so the user sees the polling cadence. */
export function SyncRing({ stamp, seconds }: { stamp?: Date; seconds: number }) {
  return <span className="sc-sync" key={stamp?.getTime() ?? 0} style={{ "--t": seconds + "s" } as CSSProperties} role="img" aria-label={"Refreshes every " + seconds + " seconds"} />;
}
