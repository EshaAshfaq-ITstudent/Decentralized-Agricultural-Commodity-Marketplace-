import { useId, useState } from "react";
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
  const gradientId = "bid-trend-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (prices.length < 2) return null;
  const min = prices.reduce((a, b) => a < b ? a : b);
  const max = prices.reduce((a, b) => a > b ? a : b);
  const spread = max - min || 1n;
  const points = prices.map((price, index) => ({
    x: 16 + index * 568 / (prices.length - 1),
    y: 94 - Number((price - min) * 760n / spread) / 10,
  }));
  const line = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  const area = `${line} L${last.x.toFixed(1)} 94 L16 94 Z`;
  return <figure className="bid-trend">
    <svg viewBox="0 0 600 110" role="img" aria-label="Price progression of confirmed bids in chain order">
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--action)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--action)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="bid-trend-grid" d="M16 94H584 M16 56H584 M16 18H584" fill="none" />
      <path className="bid-trend-area" d={area} fill={`url(#${gradientId})`} />
      <path className="bid-trend-line" d={line} pathLength={1} />
      {points.map((point, index) => <circle key={index} className="bid-trend-dot" cx={point.x.toFixed(1)} cy={point.y.toFixed(1)} r={index === points.length - 1 ? 4.2 : 2.8} />)}
    </svg>
    <figcaption className="muted">{prices.length} confirmed prices in blockchain order</figcaption>
  </figure>;
}
