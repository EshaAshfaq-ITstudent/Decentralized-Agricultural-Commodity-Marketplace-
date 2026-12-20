import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Printer, QrCode, ScanSearch } from "lucide-react";
import QRCode from "qrcode";
import { ScPage, SyncRing, HashText, Hero, StatusPill, delay } from "./SupplyUI";
import { api, label, short, toRef, type Passport as PassportData } from "./supply";

const Tick = ({ ok }: { ok: boolean }) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d={ok ? "M5 12l5 5L20 7" : "M6 6l12 12M18 6L6 18"} /></svg>;

function Lookup() {
  const go = useNavigate();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("lot") ?? "").trim();
    if (value) go("/passport/" + toRef(value));
  };
  return <ScPage><Hero kicker="Public verification" title="Commodity passport" tone="off" />
    <form className="sc-panel sc-form no-print" onSubmit={submit}>
      <label>Lot reference (the 0x value from a QR code, or the lot name)<input name="lot" required placeholder="0x... or agrotrust-demo-v1/wheat-2400kg-grade-a" /></label>
      <button className="primary sc-btn"><ScanSearch size={16} aria-hidden="true" /> Open passport</button></form></ScPage>;
}

export function Passport() {
  const { lotRef } = useParams();
  const [data, setData] = useState<PassportData>();
  const [error, setError] = useState("");
  const [qr, setQr] = useState("");
  const latest = useRef<PassportData | undefined>(undefined);
  latest.current = data;
  const [verified, setVerified] = useState<{ at: Date; runs: number; changed: boolean }>();
  const loaded = !!data;
  const url = lotRef ? new URL("/passport/" + lotRef, location.origin).href : "";

  useEffect(() => {
    if (!lotRef) return;
    let live = true;
    setData(undefined); setError("");
    api<PassportData>("/passport/" + encodeURIComponent(lotRef), { auth: false }).then((value) => { if (live) setData(value); }).catch((failure) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)); });
    void QRCode.toDataURL(url, { width: 200, margin: 1 }).then((value) => { if (live) setQr(value); }).catch(() => {});
    return () => { live = false; };
  }, [lotRef, url]);

  /** Re-check the passport against the chain every 15 s and flag any change in the record. */
  useEffect(() => {
    if (!lotRef || !loaded) return;
    setVerified(undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void api<PassportData>("/passport/" + encodeURIComponent(lotRef), { auth: false }).then((value) => {
        const changed = JSON.stringify(value) !== JSON.stringify(latest.current);
        if (changed) setData(value);
        setVerified((prev) => ({ at: new Date(), runs: (prev?.runs ?? 0) + 1, changed }));
      }).catch(() => {});
    }, 15000);
    return () => window.clearInterval(timer);
  }, [lotRef, loaded]);

  if (!lotRef) return <Lookup />;
  const v = data?.verification;
  const checks = data && v ? [
    { ok: v.certificateValid, title: v.certificateValid ? "Quality certificate is valid" : data.certificate ? (data.certificate.revoked ? "Certificate was revoked" : "Certificate is expired or invalid") : "No certificate found",
      text: data.certificate ? `Certificate #${data.certificate.id}, expires ${new Date(data.certificate.expiresAt * 1000).toLocaleDateString()}` : "A receipt has not been issued against a certificate yet." },
    { ok: v.receiptOnChain, title: v.receiptOnChain ? "Warehouse receipt exists on chain" : "No warehouse receipt on chain", text: data.receipt ? `Receipt #${data.receipt.id} is ${label(data.receipt.status).toLowerCase()}` : "Stock may be registered but is not yet receipted." },
    { ok: v.custodyEvents > 0, title: v.custodyEvents > 0 ? "Custody chain recorded" : "No custody events yet", text: data.shipment ? `${v.custodyEvents} events, shipment ${label(data.shipment.status).toLowerCase()}` : "The lot has not been dispatched." },
  ] : [];
  const allOk = checks.length > 0 && checks.every((c) => c.ok);

  return <ScPage><Hero kicker="Public verification" title={data?.commodity ? data.commodity + " passport" : "Commodity passport"} tone={error ? "bad" : data ? (allOk ? "ok" : "warn") : "off"}>
    {data?.shipment && <StatusPill status={data.shipment.status} />}</Hero>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}
    {!data && !error && <div className="skeleton" role="status" aria-label="Verifying passport" />}
    {data && <div className="sc-split">
      <div className="sc-form">
        <section className="sc-panel"><h2>Verification</h2>
          <p className="sc-live-strip sc-mono" aria-live="polite"><SyncRing stamp={verified?.at} seconds={15} /> Auto re-verifying every 15 s{verified ? ` | ${verified.runs} re-check${verified.runs === 1 ? "" : "s"}, last ${verified.at.toLocaleTimeString()}${verified.changed ? " | record changed, updated" : " | no changes"}` : ""}</p><div className="sc-checks" aria-live="polite">{checks.map((c, i) =>
          <div className="sc-check" data-ok={c.ok} style={delay(i)} key={c.title}><span className="sc-icon"><Tick ok={c.ok} /></span><div><strong>{c.title}</strong><br /><span className="sc-muted">{c.text}</span></div></div>)}</div></section>
        <section className="sc-panel"><h2>Record</h2><dl className="sc-form">
          <div><dt>Batch reference</dt><dd><HashText value={data.lotRef} /></dd></div>
          {data.certificate && <><div><dt>Report hash</dt><dd><HashText value={data.certificate.reportHash} /></dd></div>
            <div><dt>Registry (chain {data.certificate.chainId})</dt><dd className="sc-mono" style={{ overflowWrap: "anywhere" }}>{data.certificate.registry}</dd></div></>}
          {data.shipment && <div><dt>Proof of delivery</dt><dd>{data.shipment.proofRecorded ? "Hash recorded on chain" : "Not recorded yet"}</dd></div>}</dl></section>
        <section className="sc-panel"><h2>Custody history</h2>
          {!data.custody.length ? <p className="sc-empty">No custody events recorded.</p> : (
            <ul className="sc-feed">{[...data.custody].reverse().map((e, i) => <li key={e.transactionHash + i} style={delay(i)}><strong>{label(e.kind)}{e.detail ? " - " + label(e.detail) : ""}</strong>
              <span className="sc-mono">{new Date(e.at).toLocaleString()}</span><HashText value={e.transactionHash} compact /></li>)}</ul>
          )}
          <p className="sc-muted" style={{ fontSize: ".8rem" }}>Custody history is recorded from confirmed chain transactions.</p>
        </section>
      </div>
      <aside className="sc-panel" style={{ justifySelf: "start" }}><h2><QrCode size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />QR passport</h2>
        {qr ? <div className="sc-qr"><img src={qr} width="200" height="200" alt={"QR code linking to the passport for batch " + short(data.lotRef)} /></div> : <div className="skeleton" />}
        <p className="sc-mono" style={{ overflowWrap: "anywhere", fontSize: ".78rem" }}>{url}</p>
        <p className="sc-muted">This local address works on this computer. Passport data is recorded from confirmed chain events.</p>
        <button className="secondary sc-btn no-print" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Print passport</button>
        <p className="sc-note" data-tone="warn">{data.notice}</p></aside></div>}
  </ScPage>;
}
