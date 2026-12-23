import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import QRCode from "qrcode";
import { Printer, RefreshCw, ShieldAlert } from "lucide-react";
import { useApi } from "./api";
import { Badge, Empty, Skeleton, Timeline } from "./m3-ui";
import { STATUS_TONE } from "./payments-view.mjs";

type Invoice = { number: string; viewedAs: string; chainId: number; escrowContract: string; orderId: string; buyer: string; seller: string; lotRef: string;
  auction: { contract: string; id: string } | null; priceWei: string; priceEth: string; status: string; settlement: string;
  confirmedTransactions: { event: string; transactionHash: string; blockNumber: number; amountWei: string | null }[]; notice: string };

export function InvoicePage() {
  const { orderId = "" } = useParams();
  const api = useApi();
  const [invoice, setInvoice] = useState<Invoice>();
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!api.session) return;
    setLoading(true);
    try { setInvoice(await api.request<Invoice>("/invoices/" + encodeURIComponent(orderId))); setError(""); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setLoading(false); }
  }, [api.session, orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!invoice) return;
    void QRCode.toDataURL(["agrotrust", "invoice", invoice.number, invoice.chainId, invoice.escrowContract, invoice.orderId].join(":"), { margin: 1, width: 168 }).then(setQr).catch(() => setQr(""));
  }, [invoice]);

  if (!api.session) return <div className="m3-card"><Empty icon={<ShieldAlert size={30} />} title="Sign in to view this invoice" text={"Invoices are shown only to the buyer, the seller and authorized reviewers of order #" + orderId + "."}>
    <button className="primary" onClick={() => void api.signIn().catch((failure) => setError(String(failure.message ?? failure)))}>Sign in with your wallet</button>{error && <span role="alert" className="m3-sub">{error}</span>}</Empty></div>;
  if (error && !invoice) return <div className="m3-alert" role="alert">{error}</div>;
  if (!invoice) return <Skeleton rows={3} />;

  const tone = STATUS_TONE[invoice.status] ?? "muted";
  return <div className="m3">
    <div className="m3-row no-print" style={{ justifyContent: "flex-end" }}>
      <button className="secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={14} style={{ display: "inline", marginRight: ".3rem" }} />Refresh</button>
      <button className="primary" onClick={() => window.print()}><Printer size={14} style={{ display: "inline", marginRight: ".3rem" }} />Print</button>
    </div>
    <article className="m3-card m3-invoice" aria-label={"Invoice " + invoice.number}>
      <div className={"m3-stamp m3-tone-" + tone}>{invoice.status}</div>
      <header className="m3-invoice-head"><div><p className="m3-sub" style={{ margin: 0 }}>AgroTrust escrow</p><h2 style={{ fontSize: "1.6rem", fontFamily: "var(--display)" }}>Invoice</h2><div className="m3-mono">{invoice.number}</div></div>
        {qr && <img src={qr} alt="QR code with the invoice reference" width={96} height={96} style={{ borderRadius: 8, background: "#fff" }} />}</header>
      <div className="m3-grid-2" style={{ margin: "1.2rem 0" }}>
        <div><p className="m3-sub">Buyer</p><div className="m3-mono">{invoice.buyer}</div></div><div><p className="m3-sub">Seller</p><div className="m3-mono">{invoice.seller}</div></div>
        <div><p className="m3-sub">Settlement</p><Badge tone={tone}>{invoice.settlement}</Badge></div><div><p className="m3-sub">Viewed as</p><span className="m3-chip">{invoice.viewedAs}</span></div>
      </div>
      <table className="m3-table"><thead><tr><th>Item</th><th>Reference</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
        <tbody><tr><td>{invoice.auction ? "Auction #" + invoice.auction.id : "Fixed-price order"} - escrow order #{invoice.orderId}</td><td className="m3-mono">{invoice.lotRef.slice(0, 18)}...</td><td style={{ textAlign: "right" }} className="m3-mono">{invoice.priceEth} ETH</td></tr></tbody></table>
      <div className="m3-total"><span>Total</span><span className="m3-mono">{invoice.priceEth} ETH <span className="m3-sub">({invoice.priceWei} wei)</span></span></div>
      <h3 style={{ margin: "1rem 0 .6rem" }}>Confirmed transactions</h3>
      {invoice.confirmedTransactions.length === 0 ? <p className="m3-sub">No transactions recorded yet. They are recorded when you act from the Payments page.</p>
        : <Timeline items={invoice.confirmedTransactions.map((tx) => ({ key: tx.transactionHash + tx.event, title: tx.event, detail: "Block " + tx.blockNumber, meta: <span className="m3-mono">{tx.transactionHash}</span>, tone: "success" }))} />}
      <p className="m3-sub" style={{ marginTop: "1rem" }}>Escrow contract <span className="m3-mono">{invoice.escrowContract}</span> on chain {invoice.chainId}. {invoice.notice}</p>
    </article>
  </div>;
}
