import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

// Links a MetaMask wallet by signing a one-time message. No private keys ever leave the wallet (FR-12).
export default function WalletLink() {
  const { token } = useAuth();
  const [msg, setMsg] = useState("");
  async function link() {
    try {
      const eth = (window as any).ethereum;
      if (!eth) return setMsg("MetaMask not found. Install it and try again.");
      const [address] = await eth.request({ method: "eth_requestAccounts" });
      const { message } = await api("/auth/wallet/nonce", { method: "POST", token, body: JSON.stringify({ address }) });
      const signature = await eth.request({ method: "personal_sign", params: [message, address] });
      await api("/auth/wallet/link", { method: "POST", token, body: JSON.stringify({ address, signature }) });
      setMsg(`Wallet ${address.slice(0, 6)}…${address.slice(-4)} linked.`);
    } catch (e: any) { setMsg(e.message ?? "Wallet link cancelled"); }
  }
  return (<div className="flex items-center gap-3"><button className="btn-ghost" onClick={link}>Link wallet</button>
    <span role="status" className="text-sm text-ink/70">{msg}</span></div>);
}
