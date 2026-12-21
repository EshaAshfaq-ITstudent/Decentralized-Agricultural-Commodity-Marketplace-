import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Contract, formatEther, keccak256, parseEther, toUtf8Bytes } from "ethers";
import { FileText, Gavel, Inbox, Scale, Upload } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { signer, submitTransaction } from "./chain";
import { useApi } from "./api";
import { ConfirmAction } from "./ConfirmAction";
import { disputeReader, escrowContracts, formatTime, loadDisputes, loadOrder, loadOrderEvents, sameAddress, type Dispute, type EscrowContracts, type EscrowOrder, type OrderEvent } from "./escrow";
import { lifecycle, nextAction, splitAmounts, STATUS_TONE, shortAddress, weiForPercent, fmtEth } from "./payments-view.mjs";
import { useChainClock, useRefreshOnBlock } from "./live";
import { AnimatedCount, Badge, Empty, Kpi, Live, NextAction, Party, Skeleton, SplitBar, Stepper, Tabs, Timeline } from "./m3-ui";

type Evidence = { id: string; uploader: string; hash: string; mime: string; createdAt: string };
type Row = { order: EscrowOrder; dispute: Dispute };
const idPattern = /^[1-9]\d{0,17}$/;
const maxBytes = 5 * 1024 * 1024;
const types = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const EVENT_TONE: Record<string, string> = { DisputeFrozen: "warning", DisputeOpened: "warning", EvidenceSubmitted: "info", DisputeResolved: "success", DisputeSettled: "success", EscrowFunded: "info", EscrowCreated: "info", DeliveryReported: "info" };

/** Reads a file's bytes. Falls back to FileReader where Blob.arrayBuffer is unavailable (older browsers). */
function readBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsArrayBuffer(file);
  });
}

/** Exact ETH text to wei, allowing zero (the arbitrator may pay the seller in full). */
function parseEth(text: string): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(text)) throw new Error("Enter an amount in ETH with at most 18 decimals.");
  return parseEther(text);
}

export function Disputes({ account }: { account: string }) {
  const api = useApi();
  const clock = useChainClock();
  const [params, setParams] = useSearchParams();
  const orderId = idPattern.test(params.get("order") ?? "") ? (params.get("order") as string) : "";
  const [contracts, setContracts] = useState<EscrowContracts>();
  const [rows, setRows] = useState<Row[]>();
  const [arbitrator, setArbitrator] = useState(false);
  const [order, setOrder] = useState<EscrowOrder>();
  const [dispute, setDispute] = useState<Dispute>();
  const [events, setEvents] = useState<OrderEvent[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<"open" | "resolved" | "all">("open");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [over, setOver] = useState(false);
  const [percent, setPercent] = useState(50);
  const [refund, setRefund] = useState("");
  const [ruling, setRuling] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ text: string; go: () => Promise<void> }>();
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => () => { urls.current.forEach((url) => URL.revokeObjectURL(url)); }, []);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) { setPreview(""); return; }
    let url = "";
    try { url = URL.createObjectURL(file); setPreview(url); } catch { setPreview(""); } // the preview is optional
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file]);

  async function load() {
    if (!account) return;
    try {
      const c = contracts ?? await escrowContracts();
      setContracts(c);
      const reader = disputeReader(c);
      const isArbitrator = Boolean(await reader.arbitrators(account));
      setArbitrator(isArbitrator);
      const all = await loadDisputes(c);
      setRows(isArbitrator ? all : all.filter((row) => sameAddress(row.order.buyer, account) || sameAddress(row.order.seller, account)));
      if (orderId) {
        const found = await loadOrder(c, BigInt(orderId));
        setOrder(found);
        setDispute(found ? await reader.getDispute(BigInt(orderId)) as Dispute : undefined);
        setEvents(found ? await loadOrderEvents(c, BigInt(orderId)) : []);
        if (found && api.session) setEvidence(await api.request<Evidence[]>("/disputes/" + orderId + "/evidence").catch(() => []));
      } else { setOrder(undefined); setDispute(undefined); setEvents([]); setEvidence([]); }
      setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); setRows((current) => current ?? []); }
  }
  useRefreshOnBlock(clock.block + ":" + account + ":" + orderId + ":" + Boolean(api.session), load, !!account);

  // Image thumbnails for evidence (fetched with the session, never public URLs).
  useEffect(() => {
    if (!api.session) return;
    evidence.filter((item) => item.mime.startsWith("image/") && !thumbs[item.id]).forEach(async (item) => {
      try {
        const response = await fetch("/member-api/disputes/evidence/" + item.id + "/file", { headers: { Authorization: "Bearer " + api.session } });
        if (!response.ok) return;
        const url = URL.createObjectURL(await response.blob());
        urls.current.push(url);
        setThumbs((current) => ({ ...current, [item.id]: url }));
      } catch { /* the card keeps its file icon */ }
    });
  }, [evidence, api.session]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = Number(dispute?.status ?? 0n); // 0 none, 1 open, 2 resolved
  const isParty = !!order && (sameAddress(account, order.buyer) || sameAddress(account, order.seller));
  const role = !order ? "observer" : sameAddress(account, order.buyer) ? "buyer" : sameAddress(account, order.seller) ? "seller" : arbitrator ? "arbitrator" : "observer";
  const eligible = !!order && (order.status === "Funded" || (order.status === "Delivered" && clock.now <= order.acceptanceDeadline));

  const counts = { open: (rows ?? []).filter((row) => Number(row.dispute.status) === 1).length, resolved: (rows ?? []).filter((row) => Number(row.dispute.status) === 2).length };
  const list = useMemo(() => (rows ?? []).filter((row) => tab === "all" || (tab === "open" ? Number(row.dispute.status) === 1 : Number(row.dispute.status) === 2)), [rows, tab]);

  const split = useMemo(() => { if (!order) return undefined; try { return splitAmounts(order.price, parseEth(refund || "0")); } catch { return undefined; } }, [order, refund]);

  function pickFile(next?: File) {
    if (!next) return;
    if (!types.includes(next.type)) return setNotice("Upload a JPEG, PNG, WebP or PDF file.");
    if (next.size === 0 || next.size > maxBytes) return setNotice("The file must be between 1 byte and 5 MB.");
    setNotice(""); setFile(next);
  }
  const onDrop = (event: DragEvent) => { event.preventDefault(); setOver(false); pickFile(event.dataTransfer.files[0]); };

  async function chainCall(send: (d: Contract) => Promise<{ hash: string; wait: () => Promise<unknown> }>) {
    if (!contracts) return;
    const connected = await signer();
    const d = new Contract(contracts.DisputeResolution.address, contracts.DisputeResolution.abi, connected);
    await submitTransaction(async () => send(d), setNotice);
    await load();
  }

  async function uploadAndSubmit() {
    if (!file || !order) return;
    setBusy(true);
    try {
      if (!api.session) await api.signIn();
      const stored = await api.request<{ hash: string }>("/disputes/" + order.id + "/evidence", "POST", await readBytes(file), file.type);
      await chainCall((d) => status === 0 ? d.openDispute(order.id, stored.hash) : d.submitEvidence(order.id, stored.hash));
      setFile(undefined);
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }

  async function resolve() {
    if (!order) return;
    setBusy(true);
    try {
      const wei = parseEth(refund || "0");
      if (wei > order.price) throw new Error("Refund cannot exceed the locked price of " + fmtEth(order.price) + " ETH.");
      if (!ruling.trim()) throw new Error("Write the ruling. Its hash is recorded on-chain.");
      const reference = keccak256(toUtf8Bytes(ruling.trim()));
      await chainCall((d) => d.resolve(order.id, wei, reference));
      setRuling("");
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }

  async function open(item: Evidence) {
    try {
      const response = await fetch("/member-api/disputes/evidence/" + item.id + "/file", { headers: { Authorization: "Bearer " + api.session } });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Could not open the evidence.");
      const url = URL.createObjectURL(await response.blob());
      urls.current.push(url);
      window.open(url, "_blank", "noopener");
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : String(failure)); }
  }

  const setPercentAndRefund = (value: number) => { if (!order) return; setPercent(value); setRefund(formatEther(weiForPercent(order.price, value))); };

  if (!account) return <div className="m3-card"><Empty icon={<Gavel size={28} />} title="Connect your wallet" text="Open a dispute, add evidence or review the arbitration queue once connected." /></div>;
  const next = order ? nextAction(order, role, clock.now, false) : undefined;

  return <div className="m3">
    {confirm && <ConfirmAction cancel={() => setConfirm(undefined)} confirm={() => { const current = confirm; setConfirm(undefined); void current.go(); }}>{confirm.text}</ConfirmAction>}
    <div className="m3-head"><p className="m3-sub" style={{ margin: 0, maxWidth: "46rem" }}>A dispute freezes normal settlement until an arbitrator decides. Evidence files stay off-chain, only their hashes are recorded on-chain.</p><Live block={clock.block} ready={clock.ready} now={clock.now} /></div>
    {error && <div className="m3-alert" role="alert"><div className="m3-head"><span>{error}</span><button className="secondary" onClick={() => void load()}>Retry</button></div></div>}
    {notice && <div className="m3-alert m3-ok" role="status"><div className="m3-head"><span className="m3-mono">{notice}</span><button className="secondary" onClick={() => setNotice("")}>Dismiss</button></div></div>}
    <div className="m3-kpis">
      <Kpi icon={<Gavel size={14} />} label={arbitrator ? "Arbitration queue" : "Open disputes"} tone={counts.open ? "warning" : "muted"} attention={arbitrator && counts.open > 0} hint={arbitrator ? "Waiting for a decision" : "Involving you"}><AnimatedCount value={counts.open} /></Kpi>
      <Kpi icon={<Scale size={14} />} label="Resolved" tone="success" hint="Settled by an arbitrator"><AnimatedCount value={counts.resolved} /></Kpi>
      <Kpi icon={<FileText size={14} />} label="Your role" tone="info" hint={arbitrator ? "Authorized arbitrator" : "Buyer or seller"}>{arbitrator ? "Arbitrator" : "Trader"}</Kpi>
    </div>

    <div className="m3-split">
      <section className="m3-card" aria-labelledby="case-title">
        <form className="m3-row" style={{ marginBottom: "1rem" }} onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("order"); setParams(typeof value === "string" && idPattern.test(value.trim()) ? { order: value.trim() } : {}); }}>
          <label className="m3-field">Escrow order ID<input name="order" key={orderId} defaultValue={orderId} inputMode="numeric" style={{ width: "8rem" }} /></label><button className="secondary">Load order</button>
          {!api.session && <button type="button" className="secondary" onClick={() => void api.signIn().catch((failure) => setNotice(String(failure.message ?? failure)))}>Sign in for evidence</button>}
        </form>
        {!orderId && <Empty icon={<Gavel size={30} />} title="Select a case" text="Pick a dispute from the list, or load an order to open a new one." />}
        {orderId && rows === undefined && <Skeleton rows={2} />}
        {orderId && rows !== undefined && !order && <Empty icon={<Inbox size={28} />} title="No escrow order with this ID" />}
        {order && next && <div className="m3" id="case-title">
          <div className="m3-head"><div className="m3-row"><h2>Order #{String(order.id)}</h2><Badge tone={STATUS_TONE[order.status]}>{order.status}</Badge></div><div className="m3-price">{fmtEth(order.price)} <span className="m3-kpi-unit">ETH locked</span></div></div>
          <Stepper steps={lifecycle(order.status, order.acceptanceDeadline > 0).steps} />
          {status < 2 && <NextAction {...next} start={order.createdAt} end={next.deadline || undefined} now={clock.now} />}
          <dl className="m3-facts"><Party label="Buyer" address={order.buyer} you={role === "buyer"} /><Party label="Seller" address={order.seller} you={role === "seller"} />
            {status > 0 && dispute && <div><dt>Opened</dt><dd>{formatTime(Number(dispute.openedAt))} by {shortAddress(dispute.openedBy)}</dd></div>}
            {status === 2 && dispute && <div><dt>Arbitrator</dt><dd className="m3-mono">{shortAddress(dispute.arbitrator)}</dd></div>}</dl>

          {status === 2 && dispute && <div className="m3-next m3-tone-success"><strong>Decision recorded</strong>
            <SplitBar buyerPct={splitAmounts(order.price, dispute.buyerAmount).buyerPct} sellerPct={splitAmounts(order.price, dispute.buyerAmount).sellerPct} buyerText={"Buyer " + fmtEth(dispute.buyerAmount) + " ETH"} sellerText={"Seller " + fmtEth(dispute.sellerAmount) + " ETH"} />
            <p className="m3-mono">Ruling hash: {dispute.decisionEvidenceHash}</p></div>}

          {isParty && status < 2 && (status === 1 || eligible) && <div className="m3-next m3-tone-action"><strong>{status === 0 ? "Open a dispute with evidence" : "Add more evidence"}</strong>
            <p>{status === 0 ? "This freezes the escrow until an arbitrator decides." : "Evidence is hashed on-chain and shown to the arbitrator."} JPEG, PNG, WebP or PDF, up to 5 MB.</p>
            <div className={"m3-drop" + (over ? " over" : "")} role="button" tabIndex={0} onClick={() => picker.current?.click()} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") picker.current?.click(); }}
              onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
              <input ref={picker} type="file" hidden accept={types.join(",")} aria-label="Evidence file" onChange={(event) => pickFile(event.target.files?.[0])} />
              {file ? <div className="m3-row" style={{ justifyContent: "center" }}>{preview ? <img src={preview} alt="Selected evidence preview" style={{ height: "3.5rem", borderRadius: 8 }} /> : <FileText />}<span>{file.name} ({Math.ceil(file.size / 1024)} KB)</span></div> : <span><Upload size={18} style={{ display: "inline", marginRight: ".4rem" }} />Drop a file here or click to choose</span>}
            </div>
            <div><button className="primary" disabled={busy || !file} onClick={() => setConfirm({ text: status === 0 ? "Open a dispute for order #" + order.id + ". This freezes the escrow until an arbitrator decides." : "Record new evidence for order #" + order.id + ".", go: uploadAndSubmit })}>{status === 0 ? "Upload and open dispute" : "Upload and add evidence"}</button></div></div>}
          {isParty && status === 0 && !eligible && <p className="m3-sub">A dispute can be opened only while funds are held and, after delivery, inside the buyer's response window.</p>}
          {!isParty && status === 0 && <p className="m3-sub">Only the buyer or seller can open a dispute.</p>}

          {status === 1 && arbitrator && !isParty && <div className="m3-next m3-tone-warning"><strong>Arbitrator decision</strong>
            <p>Choose how the {fmtEth(order.price)} ETH is split. The buyer receives the refund, the seller receives the rest.</p>
            <SplitBar buyerPct={split?.buyerPct ?? 0} sellerPct={split?.sellerPct ?? 100} buyerText={"Buyer " + (split ? fmtEth(split.buyerWei) : "0") + " ETH"} sellerText={"Seller " + (split ? fmtEth(split.sellerWei) : fmtEth(order.price)) + " ETH"} />
            <input className="m3-range" type="range" min={0} max={100} step={1} value={percent} aria-label="Share refunded to the buyer in percent" onChange={(event) => setPercentAndRefund(Number(event.target.value))} />
            <div className="m3-row">{[["Full refund", 100], ["Split 50/50", 50], ["Pay seller", 0]].map(([label, value]) => <button key={String(label)} className="secondary" onClick={() => setPercentAndRefund(Number(value))}>{label}</button>)}</div>
            <label className="m3-field">Refund to buyer (ETH)<input inputMode="decimal" value={refund} placeholder="0" onChange={(event) => { setRefund(event.target.value.trim()); try { const wei = parseEth(event.target.value.trim() || "0"); if (wei <= order.price) setPercent(Number((wei * 100n) / order.price)); } catch { /* invalid text keeps the slider */ } }} /></label>
            {refund && !split && <span className="m3-sub" role="alert">The refund must be between 0 and {fmtEth(order.price)} ETH.</span>}
            <label style={{ display: "grid", gap: ".3rem" }}>Ruling (its hash is stored on-chain)<textarea rows={3} maxLength={2000} value={ruling} onChange={(event) => setRuling(event.target.value)} /><span className="m3-sub">{ruling.length}/2000</span></label>
            <div><button className="primary" disabled={busy || !split || !ruling.trim()} onClick={() => split && setConfirm({ text: "Settle order #" + order.id + ": buyer " + fmtEth(split.buyerWei) + " ETH, seller " + fmtEth(split.sellerWei) + " ETH. This cannot be undone.", go: resolve })}>Record decision</button></div></div>}

          {status > 0 && <div><h3 style={{ marginBottom: ".6rem" }}>Evidence ({dispute?.evidenceCount ?? 0} hashes on-chain)</h3>
            {!api.session && <p className="m3-sub">Sign in to see the uploaded files.</p>}
            {api.session && evidence.length === 0 && <p className="m3-sub">No files uploaded for this order yet.</p>}
            <div className="m3-evidence">{evidence.map((item) => <figure key={item.id} className="m3-evi" style={{ margin: 0 }}>
              <button className="thumb" style={{ border: 0, padding: 0, cursor: "pointer", background: "none" }} onClick={() => void open(item)} aria-label={"Open evidence " + item.hash.slice(0, 10)}>{thumbs[item.id] ? <img src={thumbs[item.id]} alt="Evidence thumbnail" /> : <FileText size={30} />}</button>
              <figcaption className="cap"><span className="m3-mono">{item.hash.slice(0, 14)}...</span><span className="m3-muted">{shortAddress(item.uploader)} - {item.mime.split("/")[1]}</span></figcaption></figure>)}</div></div>}
          <div><h3 style={{ marginBottom: ".6rem" }}>Case timeline</h3><Timeline items={events.map((event) => ({ key: event.txHash + event.logIndex, tone: EVENT_TONE[event.name], title: event.label, detail: event.detail, meta: formatTime(event.time) + " - block " + event.blockNumber }))} /></div>
        </div>}
      </section>

      <aside className="m3-card" aria-labelledby="cases"><div className="m3-head"><h2 id="cases">{arbitrator ? "All disputes" : "My disputes"}</h2></div>
        <div style={{ margin: ".75rem 0" }}><Tabs label="Dispute status" value={tab} onChange={setTab} items={[{ key: "open", label: "Open", count: counts.open, hot: arbitrator }, { key: "resolved", label: "Resolved", count: counts.resolved }, { key: "all", label: "All" }]} /></div>
        {rows === undefined ? <Skeleton rows={2} /> : list.length === 0 ? <Empty icon={<Inbox size={26} />} title="No disputes here" text="Cases appear instantly when they are opened on-chain." /> :
          <div className="m3-list">{list.map(({ order: o, dispute: d }) => <button key={String(o.id)} className="m3-item" aria-current={orderId === o.id.toString()} onClick={() => setParams({ order: o.id.toString() })}>
            <span className="m3-row" style={{ justifyContent: "space-between" }}><strong>Order #{String(o.id)}</strong><Badge tone={Number(d.status) === 1 ? "warning" : "success"}>{Number(d.status) === 1 ? "Open" : "Resolved"}</Badge></span>
            <span className="m3-sub">{fmtEth(o.price)} ETH - {formatTime(Number(d.openedAt))}</span><span className="m3-sub">{d.evidenceCount} evidence hash{d.evidenceCount === 1 ? "" : "es"}</span></button>)}</div>}
      </aside>
    </div>
  </div>;
}
