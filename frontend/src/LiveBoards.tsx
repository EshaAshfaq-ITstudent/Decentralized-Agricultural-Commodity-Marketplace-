import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Activity, Truck, Warehouse as WarehouseIcon } from "lucide-react";
import { StatusPill } from "./SupplyUI";
import { Sparkline } from "./LiveKit";
import { STEPS, api, label, short, type CustodyEvent, type Lot, type Prediction, type ShipmentRow } from "./supply";

/* Live boards: everything on screen is computed from the project's own records (inventory, on-chain receipts,
   shipments, custody events) and the delay model, then re-evaluated automatically on every refresh and every second.
   Nothing here is random or typed in by hand. */

type Tone = "ok" | "warn" | "bad" | "info";
type FeedItem = { id: number; at: number; text: string; tone: Tone };
const clamp = (value: number, low: number, high: number) => Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low;
const kg = (value: number) => (Number.isFinite(value) ? Math.round(value) : 0).toLocaleString() + " kg";

export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(timer); }, [ms]);
  return now;
}

/** 4m 05s, 3h 12m, 2d 5h */
export function span(ms: number) {
  if (!Number.isFinite(ms)) return "-";
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m " + String(s % 60).padStart(2, "0") + "s";
  const h = Math.floor(m / 60);
  if (h < 48) return h + "h " + String(m % 60).padStart(2, "0") + "m";
  return Math.floor(h / 24) + "d " + (h % 24) + "h";
}

/** Watches a keyed snapshot of real records and reports what changed between two refreshes. */
function useChangeFeed(state: Record<string, string>, ready: boolean, describe: (key: string, before: string | undefined, after: string) => { text: string; tone: Tone } | undefined) {
  const previous = useRef<Record<string, string> | undefined>(undefined);
  const seq = useRef(0);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const signature = JSON.stringify(state);
  useEffect(() => {
    if (!ready) return;
    const before = previous.current;
    previous.current = state;
    if (!before) return;
    const items: FeedItem[] = [];
    for (const key of Object.keys(state)) {
      if (before[key] === state[key]) continue;
      const found = describe(key, before[key], state[key]);
      if (found) items.push({ id: seq.current++, at: Date.now(), ...found });
    }
    if (items.length) setFeed((prev) => [...items.reverse(), ...prev].slice(0, 30));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready]);
  return feed;
}

function LiveBadge({ text = "Live" }: { text?: string }) {
  return <span className="sc-pill sc-live-badge" data-tone="ok">{text}</span>;
}

function Feed({ items, now, empty }: { items: FeedItem[]; now: number; empty: string }) {
  return items.length ? <ul className="sc-feed sc-live-feed" aria-live="polite">{items.map((item) => <li key={item.id} data-tone={item.tone}><strong>{item.text}</strong><span className="sc-mono">{span(now - item.at)} ago</span></li>)}</ul>
    : <p className="sc-empty">{empty}</p>;
}

// ================================ Warehouse ================================

type ReceiptInfo = { status: string; holder: string };

export function WarehouseLive({ lots, receipts, ready }: { lots: Lot[]; receipts: Record<string, ReceiptInfo>; ready: boolean }) {
  const now = useNow();
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  useEffect(() => { if (ready) setCheckedAt(Date.now()); }, [lots, receipts, ready]);

  const crops = useMemo(() => {
    const map = new Map<string, { name: string; total: number; free: number; lots: number }>();
    lots.forEach((lot) => { const c = map.get(lot.commodity) ?? { name: lot.commodity, total: 0, free: 0, lots: 0 }; c.total += lot.quantityKg; c.free += lot.availableKg; c.lots += 1; map.set(lot.commodity, c); });
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 6);
  }, [lots]);
  const total = lots.reduce((sum, lot) => sum + lot.quantityKg, 0);
  const free = lots.reduce((sum, lot) => sum + lot.availableKg, 0);
  const byTime = useMemo(() => [...lots].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0)), [lots]);
  const cumulative = useMemo(() => { let run = 0; return byTime.map((lot) => (run += lot.quantityKg)); }, [byTime]);
  const newest = byTime.length ? Date.parse(byTime[byTime.length - 1].createdAt) || undefined : undefined;

  const noReceipt = lots.filter((lot) => !lot.receiptId).length;
  const committed = lots.filter((lot) => lot.availableKg <= 0).length;
  const low = lots.filter((lot) => lot.availableKg > 0 && lot.availableKg / Math.max(lot.quantityKg, 1) < .15).length;
  const reserved = Object.values(receipts).filter((r) => r.status === "RESERVED").length;
  const redeemed = Object.values(receipts).filter((r) => r.status === "REDEEMED").length;
  const holders = new Set(Object.values(receipts).map((r) => r.holder.toLowerCase())).size;
  const checks: { tone: Tone; text: string }[] = [
    noReceipt ? { tone: "warn", text: `${noReceipt} lot${noReceipt === 1 ? "" : "s"} still without a warehouse receipt` } : { tone: "ok", text: `All ${lots.length} lots have a warehouse receipt` },
    low ? { tone: "warn", text: `${low} lot${low === 1 ? "" : "s"} below 15% available stock` } : { tone: "ok", text: "No lot is close to fully committed" },
    { tone: committed ? "info" : "ok", text: `${committed} lot${committed === 1 ? "" : "s"} fully committed to orders` },
    { tone: reserved ? "info" : "ok", text: `${reserved} receipt${reserved === 1 ? "" : "s"} reserved, ${redeemed} redeemed, held by ${holders} wallet${holders === 1 ? "" : "s"}` },
  ];

  const state = useMemo(() => Object.fromEntries(lots.map((lot) => ["lot:" + lot.id, [lot.availableKg, lot.quantityKg, receipts[lot.id]?.status ?? "NONE"].join("|")])), [lots, receipts]);
  const changes = useChangeFeed(state, ready, (key, before, after) => {
    const lot = lots.find((item) => "lot:" + item.id === key);
    if (!lot) return undefined;
    if (!before) return { tone: "ok", text: `New lot: ${kg(lot.quantityKg)} of ${lot.commodity} deposited at ${lot.location}` };
    const [fa, , fs] = before.split("|"), [ta, , ts] = after.split("|");
    const parts: string[] = [];
    if (fa !== ta) parts.push(`available ${Number(fa).toLocaleString()} to ${Number(ta).toLocaleString()} kg`);
    if (fs !== ts) parts.push(`receipt ${label(fs)} to ${label(ts)}`);
    return parts.length ? { tone: fs !== ts ? "ok" : "info", text: `${lot.commodity} lot ${short(lot.lotRef, 6, 4)}: ${parts.join(", ")}` } : undefined;
  });
  const history: FeedItem[] = useMemo(() => byTime.slice(-5).map((lot, i) => ({ id: -1 - i, at: Date.parse(lot.createdAt) || Date.now(), tone: "info" as Tone, text: `Deposited ${kg(lot.quantityKg)} of ${lot.commodity} at ${lot.location}` })), [byTime]);
  const feed = [...changes, ...history].sort((a, b) => b.at - a.at).slice(0, 12);

  return <section className="sc-panel sc-livepanel" aria-label="Live warehouse monitor">
    <h2><WarehouseIcon size={18} aria-hidden="true" />Live warehouse monitor <LiveBadge /></h2>
    <p className="sc-muted">Built from your inventory and on-chain receipts. Rules re-check automatically on every refresh (last check <span className="sc-mono">{span(now - checkedAt)}</span> ago).</p>
    {!lots.length ? <p className="sc-empty">No lots yet. This monitor fills in by itself as soon as a deposit is recorded.</p> : <>
      <div className="sc-tiles">
        <div className="sc-tile"><small>Stock on record</small><strong className="sc-mono">{kg(total)}</strong><Sparkline values={cumulative} width={110} height={22} label="Cumulative deposits over time" /></div>
        <div className="sc-tile"><small>Available now</small><strong className="sc-mono">{total ? Math.round((free / total) * 100) : 0}%</strong><div className="sc-bar"><i style={{ "--v": (total ? (free / total) * 100 : 0) + "%" } as CSSProperties} /></div><span className="sc-muted">{kg(free)} free</span></div>
        <div className="sc-tile"><small>Committed to orders</small><strong className="sc-mono">{kg(total - free)}</strong></div>
        <div className="sc-tile"><small>Last deposit</small><strong className="sc-mono">{newest ? span(now - newest) + " ago" : "-"}</strong></div>
      </div>
      <div className="sc-silos">{crops.map((crop) => { const pct = crop.total ? (crop.free / crop.total) * 100 : 0;
        return <figure className="sc-silo-card" key={crop.name}>
          <div className="sc-silo" data-tone={pct < 15 ? "bad" : pct < 40 ? "warn" : "ok"} role="img" aria-label={`${crop.name}: ${Math.round(pct)} percent of stock available`}><i style={{ "--lvl": pct + "%" } as CSSProperties} /><span className="sc-mono">{Math.round(pct)}%</span></div>
          <figcaption><strong>{crop.name}</strong><span className="sc-mono sc-muted">{kg(crop.free)} of {kg(crop.total)}</span><span className="sc-muted">{crop.lots} lot{crop.lots === 1 ? "" : "s"}, available share</span></figcaption></figure>; })}</div>
      <div className="sc-sim-grid">
        <div><h3>Automatic checks</h3><ul className="sc-rules">{checks.map((check) => <li key={check.text} data-tone={check.tone}><i className="sc-dot" data-tone={check.tone === "ok" ? "ok" : check.tone === "warn" ? "warn" : "idle"} aria-hidden="true" />{check.text}</li>)}</ul></div>
        <div><h3>Live activity</h3><Feed items={feed} now={now} empty="Waiting for the first change." /></div>
      </div></>}
  </section>;
}

// ================================ Shipments ================================

const ASSUMED = { distance_km: 420, carrier_delay_rate: .25, carrier_trips: 120, road_quality: 1, weather_severity: 0 };
const PATH = "M34 120 C130 28 250 168 350 96 S540 36 606 92";
const eventTime = (event: CustodyEvent) => { const t = Date.parse(event.createdAt); return Number.isFinite(t) ? t : Date.now(); };
const matches = (event: CustodyEvent, pattern: RegExp) => pattern.test(event.kind + " " + (event.detail ?? ""));
function startedAt(shipment: ShipmentRow) {
  const events = Array.isArray(shipment.events) ? shipment.events : [];
  const pick = (pattern: RegExp) => { const times = events.filter((event) => matches(event, pattern)).map(eventTime); return times.length ? Math.min(...times) : undefined; };
  const created = Date.parse(shipment.createdAt);
  return pick(/TRANSIT|DEPART/i) ?? pick(/COLLECT/i) ?? (Number.isFinite(created) ? created : Date.now());
}

/** Age warnings that run automatically on every shipment, using only its status and creation time. */
function agePolicy(row: ShipmentRow, now: number): { tone: Tone; note: string } {
  const hours = (now - (Date.parse(row.createdAt) || now)) / 3.6e6;
  if (row.status === "DISPUTED") return { tone: "bad", note: "In dispute" };
  if (row.status === "ASSIGNED" && hours > 24) return { tone: "warn", note: "Waiting for pickup over 24 h" };
  if (row.status === "COLLECTED" && hours > 48) return { tone: "warn", note: "Not yet departed after 48 h" };
  if (row.status === "IN_TRANSIT" && hours > 96) return { tone: "warn", note: "In transit over 4 days" };
  if (row.status === "DELIVERED" && hours > 72) return { tone: "warn", note: "Awaiting buyer acceptance over 3 days" };
  return { tone: "ok", note: "Within normal timing" };
}

/** Fleet overview across every shipment: counters, live age timers, automatic timing policy and status changes. */
export function ShipmentLive({ list, selected, onSelect, ready }: { list: ShipmentRow[]; selected?: string; onSelect?: (id: string) => void; ready: boolean }) {
  const now = useNow();
  const active = list.filter((row) => row.status !== "ACCEPTED");
  const oldest = active.length ? Math.min(...active.map((row) => Date.parse(row.createdAt) || Date.now())) : undefined;
  const state = useMemo(() => Object.fromEntries(list.map((row) => ["ship:" + row.id, row.status])), [list]);
  const feed = useChangeFeed(state, ready, (id, before, after) => {
    const row = list.find((item) => "ship:" + item.id === id);
    if (!row) return undefined;
    return before ? { tone: after === "DISPUTED" ? "bad" : "ok", text: `Shipment #${row.chainShipmentId}: ${label(before)} to ${label(after)}` } : { tone: "info", text: `New shipment #${row.chainShipmentId} created` };
  });
  return <section className="sc-panel sc-livepanel" aria-label="Live fleet board">
    <h2><Truck size={18} aria-hidden="true" />Live fleet board <LiveBadge /></h2>
    <p className="sc-muted">All shipments at a glance. Timers tick every second and statuses refresh every 5 s. Select a row to follow it on the route map below.</p>
    {!list.length ? <p className="sc-empty">No shipments yet. Tracking starts by itself when the first order is dispatched.</p> : <>
      <div className="sc-tiles">
        <div className="sc-tile"><small>Active shipments</small><strong className="sc-mono">{active.length}</strong><span className="sc-muted">{list.length - active.length} accepted</span></div>
        <div className="sc-tile"><small>In transit</small><strong className="sc-mono">{list.filter((row) => row.status === "IN_TRANSIT").length}</strong></div>
        <div className="sc-tile"><small>Awaiting acceptance</small><strong className="sc-mono">{list.filter((row) => row.status === "DELIVERED").length}</strong></div>
        <div className="sc-tile" data-warn={list.some((row) => row.status === "DISPUTED")}><small>Disputed</small><strong className="sc-mono">{list.filter((row) => row.status === "DISPUTED").length}</strong></div>
        <div className="sc-tile"><small>Oldest open</small><strong className="sc-mono">{oldest ? span(now - oldest) : "-"}</strong></div>
      </div>
      <div className="sc-board" role="list" aria-label="Active shipments">{active.slice(0, 6).map((row) => { const policy = agePolicy(row, now); const at = row.status === "DISPUTED" ? 4 : STEPS.indexOf(row.status);
        return <button type="button" className="sc-board-row" role="listitem" key={row.id} data-tone={policy.tone} aria-current={row.id === selected} data-selected={row.id === selected} onClick={() => onSelect?.(row.id)}>
          <span className="sc-mono">#{row.chainShipmentId} {short(row.orderRef, 6, 4)}</span><StatusPill status={row.status} />
          <span className="sc-track" aria-hidden="true">{STEPS.map((step, i) => <i key={step} data-on={i <= at} data-now={i === at} />)}</span>
          <span className="sc-mono">{span(now - (Date.parse(row.createdAt) || now))}</span><small className="sc-muted">{policy.note}</small></button>; })}</div>
      {feed.length > 0 && <><h3><Activity size={15} aria-hidden="true" style={{ display: "inline", marginRight: ".35rem" }} />Status changes</h3><Feed items={feed} now={now} empty="" /></>}</>}
  </section>;
}

/** Live route for ONE shipment. Active routes are projected from the shipment timeline and delay estimate; this is not GPS tracking. */
export function LiveRoute({ shipment }: { shipment: ShipmentRow }) {
  const now = useNow();
  const [lots, setLots] = useState<Lot[]>([]);
  const [prediction, setPrediction] = useState<Prediction>();
  const [modelDown, setModelDown] = useState(false);
  useEffect(() => { void api<Lot[]>("/inventory").then(setLots).catch(() => {}); }, []);

  const events = Array.isArray(shipment.events) ? shipment.events : [];
  const start = startedAt(shipment);
  const status = shipment.status;
  const weight = lots.find((lot) => lot.lotRef === shipment.lotRef)?.quantityKg;
  const key = [shipment.id, status, weight ?? "", start].join("|");
  useEffect(() => {
    const date = new Date(start);
    let live = true;
    api<Prediction>("/predict/delivery", { method: "POST", body: { ...ASSUMED, weight_t: clamp((weight ?? 22000) / 1000, .1, 60), dispatch_hour: date.getHours(), day_of_week: (date.getDay() + 6) % 7, month: date.getMonth() + 1 } })
      .then((value) => { if (live) { setPrediction(value); setModelDown(false); } }).catch(() => { if (live) { setPrediction(undefined); setModelDown(true); } });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Keep the route milestones tied to lifecycle states; checkpoint events are reported separately.
  const all = events.filter((event) => event.kind === "CHECKPOINT" && event.detail === "IN_TRANSIT").sort((a, b) => eventTime(a) - eventTime(b));
  const marks = [
    { text: "Assigned", position: 0 },
    { text: "Collected", position: .25 },
    { text: "In transit", position: .5 },
    { text: "Delivered", position: .75 },
    { text: "Accepted", position: 1 },
  ];
  const last = marks.length - 1;
  const arrived = status === "DELIVERED" || status === "ACCEPTED" || status === "DISPUTED";
  const moving = status === "ASSIGNED" || status === "COLLECTED" || status === "IN_TRANSIT";
  const reached = status === "ASSIGNED" ? 0 : status === "COLLECTED" ? 1 : status === "IN_TRANSIT" ? 2 : status === "DISPUTED" || status === "DELIVERED" ? 3 : last;
  const estimateMs = prediction && Number.isFinite(prediction.estimated_hours) ? prediction.estimated_hours * 3.6e6 : undefined;
  const lastAt = status === "IN_TRANSIT" && all.length ? eventTime(all[all.length - 1]) : start;
  const legsLeft = Math.max(1, last - reached);
  const legMs = estimateMs ? Math.max((estimateMs - (lastAt - start)) / legsLeft, 20 * 60000) : 3600000;
  const into = !moving || arrived ? 0 : clamp((now - lastAt) / legMs, 0, .92);
  const nextPosition = marks[Math.min(last, reached + 1)].position;
  const where = status === "ACCEPTED" ? 1 : status === "DELIVERED" || status === "DISPUTED" ? marks[3].position : marks[reached].position + (nextPosition - marks[reached].position) * into;
  const f = where;
  const progress = Math.round(f * 100);

  const path = useRef<SVGPathElement>(null);
  const [len, setLen] = useState(0);
  useLayoutEffect(() => { if (path.current) setLen(path.current.getTotalLength()); }, []);
  const at = (fraction: number) => {
    if (!path.current || !len) return undefined;
    try { return path.current.getPointAtLength(len * clamp(fraction, 0, 1)); } catch { return undefined; }
  };
  const truck = at(f), ahead = at(f + .01), behind = at(f - .01);
  const angle = truck && ahead && behind ? Math.min(35, Math.max(-35, Math.atan2(ahead.y - behind.y, ahead.x - behind.x) * 180 / Math.PI || 0)) : 0;

  const elapsedMs = now - start;
  const remainingMs = estimateMs !== undefined ? estimateMs - elapsedMs : undefined;
  const heading = marks[Math.min(last, reached + 1)].text;
  const status2 = status === "ASSIGNED" ? "Simulated route preview · awaiting carrier pickup" : status === "COLLECTED" ? "Simulating route to " + heading : status === "DISPUTED" ? "Held: delivery disputed" : status === "DELIVERED" ? "Delivered · awaiting buyer" : status === "ACCEPTED" ? "Accepted by buyer" : "Heading to " + heading;

  return <div className="sc-liveroute" data-moving={moving}>
    <div className="sc-liveroute-head"><strong>{status2}</strong>{moving && <span className="sc-pill sc-live-badge" data-tone="ok">{status === "ASSIGNED" ? "Preview" : "Moving"}</span>}</div>
    <div className="sc-route-progress">
      <span>Projected route progress</span>
      <div className="sc-route-progress-track" role="progressbar" aria-label="Projected route progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <span style={{ width: progress + "%" }} />
      </div>
      <strong>{progress}%</strong>
    </div>
    <svg className="sc-map sc-live-map" viewBox="0 0 640 190" role="img" aria-label={`${status2}. ${all.length} checkpoints recorded.`} data-moving={moving}>
      <path ref={path} className="sc-route-base" d={PATH} />
      <path className="sc-sim-trail" pathLength={1} strokeDasharray={`${f} 1`} d={PATH} />
      {moving && <path className="sc-flow" pathLength={1} d={PATH} />}
      {marks.map((mark, i) => { const p = at(mark.position); if (!p) return null; const up = i % 2 === 0;
        const anchor = i === 0 ? "start" : i === last ? "end" : "middle"; const x = i === 0 ? p.x - 8 : i === last ? p.x + 8 : p.x;
        return <g key={i}><circle className="sc-pin" data-done={i <= reached} data-next={i === reached + 1 && status !== "ACCEPTED" && status !== "DISPUTED"} cx={p.x} cy={p.y} r={i === last ? 8 : 6} />
          <text x={x} y={p.y + (up ? -16 : 28)} textAnchor={anchor}>{mark.text}</text></g>; })}
      {truck && <g className="sc-truck" data-stalled={status === "DISPUTED"} data-moving={moving} transform={`translate(${truck.x.toFixed(1)} ${truck.y.toFixed(1)}) rotate(${angle.toFixed(1)})`}>
        <circle className="halo" r="17" />
        <g className="sc-truck bob">
          {moving && <><line className="streak" x1="-16" y1="-3" x2="-26" y2="-3" /><line className="streak s2" x1="-16" y1="1" x2="-30" y2="1" /><line className="streak s3" x1="-16" y1="5" x2="-24" y2="5" /></>}
          <rect x="-13" y="-11" width="17" height="12" rx="2" /><rect x="5" y="-7" width="9" height="8" rx="2" />
          <g className="sc-truck wheel"><circle cx="-7" cy="3" r="3" /><line x1="-7" y1="0.6" x2="-7" y2="5.4" /></g>
          <g className="sc-truck wheel"><circle cx="9" cy="3" r="3" /><line x1="9" y1="0.6" x2="9" y2="5.4" /></g>
        </g></g>}
    </svg>
    <div className="sc-tiles">
      <div className="sc-tile"><small>Time since departure</small><strong className="sc-mono">{status === "ASSIGNED" ? "Not departed" : span(elapsedMs)}</strong></div>
      <div className="sc-tile" data-warn={remainingMs !== undefined && remainingMs < 0 && moving}><small>{remainingMs !== undefined && remainingMs < 0 ? "Past model estimate by" : "Model ETA in"}</small>
        <strong className="sc-mono">{arrived ? "Delivered" : remainingMs === undefined ? "-" : span(Math.abs(remainingMs))}</strong>
        {prediction && <span className="sc-muted">Estimate {prediction.estimated_hours} h ({prediction.estimated_hours_p10}-{prediction.estimated_hours_p90})</span>}</div>
      <div className="sc-tile"><small>Checkpoints</small><strong className="sc-mono">{all.length}</strong><span className="sc-muted">{all.length ? "last " + span(now - eventTime(all[all.length - 1])) + " ago" : "none yet"}</span></div>
      <div className="sc-tile"><small>Delay risk</small>{prediction ? <strong className="sc-mono" data-tone={prediction.risk_level}>{Math.round(prediction.delay_probability * 100)}% {prediction.risk_level}</strong> : <strong className="sc-mono">{modelDown ? "Model offline" : "..."}</strong>}<span className="sc-muted">auto, advisory</span></div>
    </div>
    <p className="sc-muted" style={{ fontSize: ".78rem" }}>The animated route is a projection, not GPS; the on-chain shipment status remains authoritative. The delay model uses the lot weight and shipment time, while distance, carrier rate, road and weather are assumptions (420 km, 0.25, fair, clear).</p>
  </div>;
}
