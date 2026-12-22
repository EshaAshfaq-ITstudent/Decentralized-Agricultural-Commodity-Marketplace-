import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

type Item = { id: number; pricePerKg: number; batch: { crop: string; grade: number; location: string; quantityKg: number; batchCode: string }; seller: { name: string } };

export default function Catalogue() {
  const { user, token } = useAuth();
  const [filters, setFilters] = useState({ crop: "", grade: "", location: "", minPrice: "", maxPrice: "" });
  const [data, setData] = useState<{ total: number; items: Item[] }>({ total: 0, items: [] });
  const [msg, setMsg] = useState(""); const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    try { setData(await api(`/listings?${qs}`)); } catch (e: any) { setMsg(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);                       // initial load; filters apply on Search
  const set = (k: string) => (e: any) => setFilters({ ...filters, [k]: e.target.value });

  async function reserve(id: number) {
    try { await api(`/listings/${id}/reserve`, { method: "POST", token }); setMsg("Lot reserved. Fund the escrow to complete the order."); load(); }
    catch (e: any) { setMsg(e.message); }
  }

  return (<div className="space-y-5">
    <h1 className="text-2xl font-bold">Available lots</h1>
    <form onSubmit={(e) => { e.preventDefault(); load(); }} className="grid gap-3 rounded border border-line bg-white p-4 sm:grid-cols-3 lg:grid-cols-6">
      <label className="text-sm">Crop<select className="field-input mt-1" value={filters.crop} onChange={set("crop")}><option value="">All</option><option>WHEAT</option><option>RICE</option><option>MAIZE</option></select></label>
      <label className="text-sm">Grade<select className="field-input mt-1" value={filters.grade} onChange={set("grade")}><option value="">Any</option>{[1,2,3,4,5].map((g) => <option key={g}>{g}</option>)}</select></label>
      <label className="text-sm">Location<input className="field-input mt-1" value={filters.location} onChange={set("location")} /></label>
      <label className="text-sm">Min price/kg<input type="number" min={0} className="field-input mt-1" value={filters.minPrice} onChange={set("minPrice")} /></label>
      <label className="text-sm">Max price/kg<input type="number" min={0} className="field-input mt-1" value={filters.maxPrice} onChange={set("maxPrice")} /></label>
      <div className="flex items-end"><button className="btn w-full">Search</button></div>
    </form>
    {msg && <p role="status" className="text-sm">{msg}</p>}
    {loading ? <p>Loading lots…</p> : data.items.length === 0 ? <p>No lots match these filters. Try widening the price range.</p> :
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{data.items.map((i) => (
        <li key={i.id} className="rounded border border-line bg-white p-4">
          <div className="flex items-baseline justify-between"><h2 className="font-bold">{i.batch.crop} · Grade {i.batch.grade}</h2>
            <span className="text-lg font-bold text-field">{i.pricePerKg}<span className="text-xs font-normal"> /kg</span></span></div>
          <p className="mt-1 text-sm text-ink/70">{i.batch.quantityKg.toLocaleString()} kg · {i.batch.location}</p>
          <p className="text-xs text-ink/60">Batch {i.batch.batchCode} · sold by {i.seller.name}</p>
          {user?.role === "BUYER" && <button className="btn mt-3" onClick={() => reserve(i.id)}>Reserve lot</button>}
        </li>))}</ul>}
  </div>);
}
