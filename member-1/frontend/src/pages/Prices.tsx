import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../lib/api";

type Pred = { date: string; price: number; low: number; high: number };

export default function Prices() {
  const [market, setMarket] = useState("Karachi");
  const [hist, setHist] = useState<{ date: string; price: number }[]>([]);
  const [simulated, setSimulated] = useState(false);
  const [fc, setFc] = useState<any>(null); const [err, setErr] = useState("");

  useEffect(() => {
    setErr(""); setFc(null);
    api(`/prices/history?crop=WHEAT&market=${market}&days=180`).then((r) => { setHist(r.points.map((p: any) => ({ date: p.date.slice(0, 10), price: p.price }))); setSimulated(r.simulated); }).catch((e) => setErr(e.message));
    api(`/prices/forecast?crop=WHEAT&market=${market}`).then(setFc).catch((e) => setErr(e.message));
  }, [market]);

  const forecastRows: any[] = fc?.status === "ok" ? fc.predictions.map((p: Pred) => ({ date: p.date, forecast: p.price, low: p.low, high: p.high })) : [];
  const series = [...hist.slice(-60), ...forecastRows];

  return (<div className="space-y-4">
    <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Wheat prices (PKR / 40 kg)</h1>
      <label className="text-sm">Market <select className="field-input ml-2 w-auto" value={market} onChange={(e) => setMarket(e.target.value)}><option>Karachi</option><option>Lahore</option></select></label></div>
    {simulated && <p className="rounded border border-wheat bg-wheat/10 p-2 text-sm">Demo data is simulated and does not reflect real market prices.</p>}
    {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
    <div className="h-80 rounded border border-line bg-white p-3" role="img" aria-label="Price history and forecast line chart">
      <ResponsiveContainer><LineChart data={series}><CartesianGrid stroke="#D5DCD2" /><XAxis dataKey="date" minTickGap={40} fontSize={12} /><YAxis domain={["auto", "auto"]} fontSize={12} /><Tooltip />
        <Line dataKey="price" stroke="#1F3D2B" dot={false} name="Observed" /><Line dataKey="forecast" stroke="#D9A441" strokeWidth={2} strokeDasharray="5 4" name="Forecast" />
        <Line dataKey="low" stroke="#D9A441" strokeOpacity={0.4} dot={false} name="Low (95%)" /><Line dataKey="high" stroke="#D9A441" strokeOpacity={0.4} dot={false} name="High (95%)" /></LineChart></ResponsiveContainer></div>
    {fc?.status === "ok" ? <p className="text-sm text-ink/70">Model {fc.model_version} · generated {new Date(fc.timestamp).toLocaleString()} · {fc.limitations}</p>
      : fc && <p className="text-sm text-ink/70">{fc.message ?? "Forecast unavailable."}</p>}
  </div>);
}
