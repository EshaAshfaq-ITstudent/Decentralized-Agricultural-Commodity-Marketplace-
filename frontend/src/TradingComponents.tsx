import { useState } from "react";
import { Copy } from "lucide-react";

export function TransactionReference({ hash }: { hash: string }) {
  const [status, setStatus] = useState("");
  return <span className="transaction-reference">
    <code title={hash}>{hash.slice(0, 10)}...{hash.slice(-6)}</code>
    <button type="button" aria-label="Copy transaction hash" title="Copy transaction hash" onClick={() => {
      void navigator.clipboard.writeText(hash).then(() => setStatus("Copied")).catch(() => setStatus("Clipboard unavailable"));
    }}><Copy size={15} aria-hidden="true"/></button>
    {status && <small role="status">{status}</small>}
  </span>;
}

export function BidTrend({ prices }: { prices: bigint[] }) {
  if (prices.length < 2) return null;
  const min = prices.reduce((a, b) => a < b ? a : b);
  const max = prices.reduce((a, b) => a > b ? a : b);
  const spread = max - min || 1n;
  const points = prices.map((price, index) => [16 + index * 568 / (prices.length - 1), 94 - Number((price - min) * 760n / spread) / 10].join(",")).join(" ");
  return <figure className="bid-trend">
    <svg viewBox="0 0 600 110" role="img" aria-label="Price progression of confirmed bids in chain order">
      <path d="M16 94H584 M16 56H584 M16 18H584" fill="none" stroke="var(--border)" />
      <polyline points={points} fill="none" stroke="var(--action)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
    <figcaption className="muted">{prices.length} confirmed prices in blockchain order</figcaption>
  </figure>;
}
