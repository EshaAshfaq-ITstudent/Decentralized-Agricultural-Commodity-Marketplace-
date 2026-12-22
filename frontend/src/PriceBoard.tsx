import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { ChartNoAxesCombined, TrendingUp } from "lucide-react";
import { Hero, Kpis, Notice, ScPage, SyncRing } from "./SupplyUI";
import { api } from "./supply";
import { CROPS, MARKETS, explainMarketplace, type Forecast, type ForecastPoint, type PriceHistory, type PricePoint } from "./marketplace";
import "./marketplace.css";

type Query = { crop: string; market: string; days: string };

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString([], { day: "2-digit", month: "short" }) : value;
}

function PriceChart({ history, forecast }: { history: PricePoint[]; forecast: ForecastPoint[] }) {
  if (!history.length && !forecast.length) return <p className="sc-empty">No price points are recorded for this crop and market yet.</p>;
  const width = 760, height = 300, left = 58, right = 20, top = 22, bottom = 42;
  const values = [...history.map((point) => point.price), ...forecast.flatMap((point) => [point.low, point.high])];
  const rawMin = Math.min(...values), rawMax = Math.max(...values);
  const span = rawMax - rawMin || Math.max(1, rawMax * 0.05);
  const min = rawMin - span * 0.08, max = rawMax + span * 0.08;
  const count = history.length + forecast.length;
  const x = (index: number) => left + (count <= 1 ? 0 : (index / (count - 1)) * (width - left - right));
  const y = (value: number) => top + ((max - value) / (max - min)) * (height - top - bottom);
  const historyPath = history.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(point.price).toFixed(1)}`).join(" ");
  const forecastPath = forecast.length
    ? (history.length ? `M${x(history.length - 1).toFixed(1)} ${y(history[history.length - 1].price).toFixed(1)} ` : "") +
      forecast.map((point, index) => `L${x(history.length + index).toFixed(1)} ${y(point.price).toFixed(1)}`).join(" ")
    : "";
  const bandPath = forecast.length ? forecast.map((point, index) => `${index ? "L" : "M"}${x(history.length + index).toFixed(1)} ${y(point.high).toFixed(1)}`).join(" ") + " " +
    [...forecast].reverse().map((point, index) => `L${x(history.length + forecast.length - 1 - index).toFixed(1)} ${y(point.low).toFixed(1)}`).join(" ") + " Z" : "";
  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({ value: min + (max - min) * fraction, y: y(min + (max - min) * fraction) }));
  const dates = [...history.map((point) => point.date), ...forecast.map((point) => point.date)];
  const labelIndexes = [...new Set([0, Math.floor((count - 1) / 3), Math.floor(((count - 1) * 2) / 3), count - 1])].filter((index) => index >= 0 && index < count);
  return <div className="mc-chart-wrap">
    <svg className="mc-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Price history with ${history.length} points${forecast.length ? ` and ${forecast.length}-day forecast` : ""}`}>
      {gridLines.map((line) => <g key={line.y}>
        <line className="mc-grid" x1={left} x2={width - right} y1={line.y} y2={line.y} />
        <text className="mc-axis" x={left - 9} y={line.y + 4} textAnchor="end">{line.value.toFixed(1)}</text>
      </g>)}
      {forecast.length > 0 && history.length > 0 && <line className="mc-divider" x1={x(history.length - 1)} x2={x(history.length - 1)} y1={top} y2={height - bottom} />}
      {bandPath && <path className="mc-band" d={bandPath} />}
      {historyPath && <path className="mc-history" d={historyPath} />}
      {forecastPath && <path className="mc-forecast" d={forecastPath} />}
      {forecast.map((point, index) => <circle key={point.date} className="mc-point-forecast" cx={x(history.length + index)} cy={y(point.price)} r="3.2" />)}
      {history.length > 0 && <circle className="mc-point-history" cx={x(history.length - 1)} cy={y(history[history.length - 1].price)} r="4" />}
      {labelIndexes.map((index) => <text key={index} className="mc-axis" x={x(index)} y={height - 14} textAnchor={index === 0 ? "start" : index === count - 1 ? "end" : "middle"}>{formatDate(dates[index])}</text>)}
    </svg>
    <div className="mc-legend">
      <span><i className="mc-swatch mc-swatch-history" aria-hidden="true" />Recorded history</span>
      {forecast.length > 0 && <span><i className="mc-swatch mc-swatch-forecast" aria-hidden="true" />7-day forecast</span>}
      {forecast.length > 0 && <span><i className="mc-swatch mc-swatch-band" aria-hidden="true" />Approximate 95% band</span>}
    </div>
  </div>;
}

export function PriceBoard() {
  const [draft, setDraft] = useState<Query>({ crop: "WHEAT", market: "Karachi", days: "90" });
  const [query, setQuery] = useState<Query>(draft);
  const [history, setHistory] = useState<PriceHistory>();
  const [forecast, setForecast] = useState<Forecast>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const [notice, setNotice] = useState("");

  const load = useCallback(async (active: Query) => {
    setLoading(true); setError("");
    const params = new URLSearchParams({ crop: active.crop, market: active.market, days: active.days });
    try {
      const [historyResult, forecastResult] = await Promise.all([
        api<PriceHistory>("/prices/history?" + params.toString(), { auth: false }),
        api<Forecast>("/prices/forecast?" + new URLSearchParams({ crop: active.crop, market: active.market }).toString(), { auth: false }),
      ]);
      setHistory(historyResult); setForecast(forecastResult); setLastUpdated(new Date());
    } catch (failure) {
      setError(explainMarketplace(failure)); setHistory(undefined); setForecast(undefined);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(query); }, [query, load]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.crop === query.crop && draft.market === query.market && draft.days === query.days) {
      setNotice("Refreshing the same selection."); void load(query);
    } else setQuery({ ...draft });
  }

  const points = history?.points ?? [];
  const latest = points.length ? points[points.length - 1].price : 0;
  const previous = points.length > 1 ? points[points.length - 2].price : latest;
  const changePercent = previous ? ((latest - previous) / previous) * 100 : 0;
  const highest = points.length ? Math.max(...points.map((point) => point.price)) : 0;
  const lowest = points.length ? Math.min(...points.map((point) => point.price)) : 0;
  const forecastPoints = forecast?.status === "ok" ? forecast.predictions : [];
  const forecastReady = forecast?.status === "ok";

  return <ScPage>
    <Hero kicker={loading ? "Loading price outlook" : "Wheat and grain price outlook"} title="Price history and forecast" tone={error ? "bad" : "ok"}>
      <div className="sc-form" style={{ justifyItems: "end", gap: ".35rem" }}>
        <span className="sc-pill" data-tone={forecastReady ? "ok" : "warn"}>{forecastReady ? forecast.model_version : forecast ? "Forecast unavailable" : "Checking forecast"}</span>
        {lastUpdated && <small className="sc-muted sc-mono"><SyncRing stamp={lastUpdated} seconds={30} /> Updated {lastUpdated.toLocaleTimeString()}</small>}
      </div>
    </Hero>
    <Kpis ready={!loading && !!history} items={[
      { label: "Latest price", value: latest, decimals: 2, suffix: " /kg" },
      { label: "Highest in window", value: highest, decimals: 2, suffix: " /kg" },
      { label: "Lowest in window", value: lowest, decimals: 2, suffix: " /kg" },
      { label: "Data points", value: points.length },
    ]} />
    <section className="sc-panel">
      <form className="sc-form" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }} onSubmit={submit}>
        <label>Crop<select value={draft.crop} onChange={(event) => setDraft({ ...draft, crop: event.target.value })}>
          {CROPS.map((crop) => <option key={crop} value={crop}>{crop}</option>)}</select></label>
        <label>Market<select value={draft.market} onChange={(event) => setDraft({ ...draft, market: event.target.value })}>
          {MARKETS.map((market) => <option key={market} value={market}>{market}</option>)}</select></label>
        <label>History window<select value={draft.days} onChange={(event) => setDraft({ ...draft, days: event.target.value })}>
          <option value="30">Last 30 days</option><option value="90">Last 90 days</option>
          <option value="180">Last 180 days</option><option value="365">Last 365 days</option></select></label>
        <button className="primary sc-btn" disabled={loading} style={{ alignSelf: "end" }}>{loading ? "Loading..." : "Load outlook"}</button>
      </form>
      <p className="sc-note" style={{ marginTop: ".75rem" }} data-tone={history?.simulated ? "warn" : undefined}>
        {history?.simulated
          ? "This history is a clearly labelled SIMULATED demo dataset, not licensed market data. Use the forecast as decision support only; it is not financial advice."
          : "Price history comes from the local database. The forecast is decision support only and is not financial advice."}
      </p>
    </section>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}

    <div className="sc-split">
      <section className="sc-panel" aria-label="Price chart">
        <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2><ChartNoAxesCombined size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />{query.crop} | {query.market}</h2>
          <span className="sc-pill" data-tone={changePercent > 0 ? "ok" : changePercent < 0 ? "warn" : "idle"}>{changePercent > 0 ? "+" : ""}{changePercent.toFixed(2)}% day change</span>
        </header>
        {loading ? <div className="skeleton" role="status" aria-label="Loading price chart" /> : <PriceChart history={points} forecast={forecastPoints} />}
      </section>

      <section className="sc-panel" aria-label="Forecast details">
        <h2><TrendingUp size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />7-day forecast</h2>
        {loading ? <div className="skeleton" /> : forecast?.status === "unavailable"
          ? <p className="sc-note" data-tone="warn">{forecast.message}</p>
          : forecast?.status === "ok" ? <>
            <div className="sc-table-wrap"><table className="sc-table"><thead><tr><th>Date</th><th>Price</th><th>Low</th><th>High</th></tr></thead><tbody>
              {forecast.predictions.map((point, index) => <tr key={point.date} style={{ "--i": index } as CSSProperties}>
                <td>{formatDate(point.date)}</td><td className="sc-mono">{point.price.toFixed(2)}</td>
                <td className="sc-mono">{point.low.toFixed(2)}</td><td className="sc-mono">{point.high.toFixed(2)}</td></tr>)}
            </tbody></table></div>
            <p className="sc-muted sc-mono">Model {forecast.model_version} | {new Date(forecast.timestamp).toLocaleString()}</p>
            {forecast.limitations && <p className="sc-note" data-tone="warn">{forecast.limitations}</p>}
          </> : <p className="sc-empty">Forecast results will appear here.</p>}
        <h3 style={{ marginTop: "1rem" }}>Recent recorded prices</h3>
        {points.length ? <div className="sc-table-wrap"><table className="sc-table"><thead><tr><th>Date</th><th>Price /kg</th></tr></thead><tbody>
          {[...points].reverse().slice(0, 8).map((point, index) => <tr key={point.date} style={{ "--i": index } as CSSProperties}>
            <td>{formatDate(point.date)}</td><td className="sc-mono">{point.price.toFixed(2)}</td></tr>)}
        </tbody></table></div> : <p className="sc-empty">No recorded points in this window.</p>}
      </section>
    </div>
    <Notice message={notice} clear={() => setNotice("")} />
  </ScPage>;
}
