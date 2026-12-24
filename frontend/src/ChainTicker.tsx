import { useEffect, useState } from "react";
import { useOwnWallet } from "./agroWallet";

function strip(value: string) {
  return value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

/**
 * Slim ledger tape under the workspace header. Shows the real wallet state and live UTC
 * clock with a seamless blockchain-style scroll; decorative for assistive tech.
 */
export function ChainTicker() {
  const wallet = useOwnWallet();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const walletText = wallet.address
    ? `${strip(wallet.address)} · ${wallet.unlocked ? "UNLOCKED" : "LOCKED"}`
    : "NOT CONNECTED";

  const items = [
    { label: "Ledger", value: "AgroTrust chain" },
    { label: "Network", value: "31337 · Local" },
    { label: "Wallet", value: walletText },
    { label: "UTC", value: now.toISOString().slice(11, 19) },
    { label: "Custody", value: "Self-custody" },
    { label: "Settlement", value: "On-chain" },
    { label: "Mode", value: "Verified lots" },
  ];

  const list = (duplicate: boolean) => (
    <ul aria-hidden={duplicate || undefined}>
      {items.map((item) => (
        <li key={item.label}><span>{item.label}</span><b>{item.value}</b></li>
      ))}
    </ul>
  );

  return (
    <div className="chain-ticker" aria-hidden="true">
      <div className="chain-ticker-track">{list(false)}{list(true)}</div>
    </div>
  );
}
