import { FormEvent, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import WalletLink from "../components/WalletLink";

type Lot = { id: number; batchCode: string; crop: string; quantityKg: number; grade: number; location: string; verified: boolean; listings: { id: number; status: string; pricePerKg: number }[] };

export default function FarmerDashboard() {
  const { token, user } = useAuth();
  const [lots, setLots] = useState<Lot[]>([]); const [msg, setMsg] = useState("");
  const [f, setF] = useState({ batchCode: "", crop: "WHEAT", quantityKg: "", grade: "2", location: "" });
  const [price, setPrice] = useState<Record<number, string>>({});
  const load = () => api("/lots/mine", { token }).then(setLots).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, []);

  async function create(e: FormEvent) {
    e.preventDefault(); setMsg("");
    try { await api("/lots", { method: "POST", token, body: JSON.stringify({ ...f, quantityKg: Number(f.quantityKg), grade: Number(f.grade) }) });
      setF({ ...f, batchCode: "", quantityKg: "" }); setMsg("Lot registered. Request an inspection to get it verified."); load(); }
    catch (x: any) { setMsg(x.message); }
  }
  async function list(id: number) {
    try { await api("/listings", { method: "POST", token, body: JSON.stringify({ batchId: id, pricePerKg: Number(price[id]) }) }); setMsg("Lot listed."); load(); }
    catch (x: any) { setMsg(x.message); }
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  return (<div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">My lots</h1><WalletLink /></div>
    {!user?.verified && <p role="alert" className="rounded border border-wheat bg-wheat/10 p-3 text-sm">Your account is waiting for admin verification. You can prepare lots, but cannot register them until you are verified.</p>}
    <form onSubmit={create} className="grid gap-3 rounded border border-line bg-white p-4 sm:grid-cols-3 lg:grid-cols-6">
      <label className="text-sm">Batch ID<input className="field-input mt-1" value={f.batchCode} onChange={set("batchCode")} required minLength={3} /></label>
      <label className="text-sm">Crop<select className="field-input mt-1" value={f.crop} onChange={set("crop")}><option>WHEAT</option><option>RICE</option><option>MAIZE</option></select></label>
      <label className="text-sm">Quantity (kg)<input type="number" min={1} step={1} className="field-input mt-1" value={f.quantityKg} onChange={set("quantityKg")} required /></label>
      <label className="text-sm">Grade<select className="field-input mt-1" value={f.grade} onChange={set("grade")}>{[1,2,3,4,5].map((g) => <option key={g}>{g}</option>)}</select></label>
      <label className="text-sm">Location<input className="field-input mt-1" value={f.location} onChange={set("location")} required /></label>
      <div className="flex items-end"><button className="btn w-full">Register lot</button></div>
    </form>
    {msg && <p role="status" className="text-sm">{msg}</p>}
    {lots.length === 0 ? <p>You have no lots yet. Register your first batch above.</p> :
      <div className="overflow-x-auto rounded border border-line bg-white"><table className="w-full text-sm">
        <thead className="border-b border-line text-left"><tr><th className="p-3">Batch</th><th>Crop</th><th>Qty (kg)</th><th>Grade</th><th>Status</th><th>Listing</th></tr></thead>
        <tbody>{lots.map((l) => { const active = l.listings.find((x) => ["ACTIVE", "RESERVED"].includes(x.status));
          return (<tr key={l.id} className="border-b border-line last:border-0"><td className="p-3">{l.batchCode}</td><td>{l.crop}</td><td>{l.quantityKg.toLocaleString()}</td><td>{l.grade}</td>
            <td>{l.verified ? "Verified" : "Awaiting inspection"}</td>
            <td>{active ? `${active.status} at ${active.pricePerKg}/kg` : l.verified ?
              <span className="flex gap-2"><input aria-label={`Price per kg for ${l.batchCode}`} type="number" min={1} className="field-input w-24" value={price[l.id] ?? ""} onChange={(e) => setPrice({ ...price, [l.id]: e.target.value })} />
                <button className="btn-ghost" onClick={() => list(l.id)} disabled={!price[l.id]}>List</button></span> : "—"}</td></tr>); })}</tbody></table></div>}
  </div>);
}
