import { useEffect, useId, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

/* Shared, dependency-free visuals for the marketplace pages: crop photography with a safe fallback,
   a cross-fading harvest showcase, a moving price ticker and accessible pure-SVG charts. */

export const FALLBACK_IMAGE = "/harvest/field.webp";

export type CropKey = "wheat" | "rice" | "maize" | "field";

/** Map any crop, commodity or subject text to one of the local harvest photographs. */
export function cropKey(text?: string | null): CropKey {
  const value = (text ?? "").toLowerCase();
  if (value.includes("wheat")) return "wheat";
  if (value.includes("rice") || value.includes("basmati") || value.includes("paddy")) return "rice";
  if (value.includes("maize") || value.includes("corn")) return "maize";
  return "field";
}

export function cropImage(text?: string | null): string {
  const key = cropKey(text);
  return key === "field" ? FALLBACK_IMAGE : `/harvest/${key}.webp`;
}

/** An <img> that always falls back to the local harvest field if an asset is missing or fails to load. */
export function SafeImage({ src, fallback = FALLBACK_IMAGE, alt, className, loading = "lazy", width, height }: {
  src: string; fallback?: string; alt: string; className?: string; loading?: "eager" | "lazy"; width?: number; height?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <img src={failed ? fallback : src} alt={alt} className={className} loading={loading} decoding="async" width={width} height={height}
    onError={() => { if (!failed) setFailed(true); }} />;
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- harvest showcase (auto-advancing crop photography) ---------- */

export const CROP_SLIDES: { key: CropKey; crop: string; label: string; image: string; blurb: string }[] = [
  { key: "wheat", crop: "WHEAT", label: "Wheat", image: "/harvest/wheat.webp", blurb: "Golden grain lots, inspector-verified and ready for flour mills." },
  { key: "rice", crop: "RICE", label: "Rice", image: "/harvest/rice.webp", blurb: "Basmati and paddy stock graded, warehoused and tokenized." },
  { key: "maize", crop: "MAIZE", label: "Maize", image: "/harvest/maize.webp", blurb: "Feed-grade yellow maize with confirmed quality certificates." },
];

export type TrendSnapshot = { latest: number; change: number };

export function CropShowcase({ trends = {}, onExplore }: { trends?: Partial<Record<string, TrendSnapshot>>; onExplore?: (crop: string) => void }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [still, setStill] = useState(reduced);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setStill(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const running = !still && !paused && !hover && !focus;
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => setIndex((current) => (current + 1) % CROP_SLIDES.length), 5200);
    return () => window.clearTimeout(timer);
  }, [index, running]);
  const go = (step: number) => setIndex((current) => (current + step + CROP_SLIDES.length) % CROP_SLIDES.length);
  const slide = CROP_SLIDES[index];
  const trend = trends[slide.crop];
  return <section className="mkt-showcase" aria-roledescription="carousel" aria-label="Harvest crop showcase" data-autoplay={running}
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocusCapture={() => setFocus(true)}
    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocus(false); }}>
    <div className="mkt-showcase-stage">
      {CROP_SLIDES.map((item, i) => <div key={item.key} className={"mkt-showcase-slide" + (i === index ? " is-active" : "")} aria-hidden={i !== index}>
        <SafeImage src={item.image} alt="" loading={i === 0 ? "eager" : "lazy"} width={720} height={720} />
      </div>)}
      <span className="mkt-showcase-shade" aria-hidden="true" />
      <div className="mkt-showcase-copy" key={slide.key}>
        <span className="mkt-showcase-kicker"><i aria-hidden="true" />{slide.crop} spotlight</span>
        <h3>{slide.label} <em>verified lots</em></h3>
        <p>{slide.blurb}</p>
        <div className="mkt-showcase-actions">
          {trend && <span className="mkt-showcase-price"><strong>{trend.latest.toFixed(2)}</strong><small>/kg</small><i data-dir={trend.change >= 0 ? "up" : "down"}>{trend.change >= 0 ? "+" : ""}{trend.change.toFixed(2)}%</i></span>}
          {onExplore && <button type="button" className="mkt-showcase-cta" onClick={() => onExplore(slide.crop)}>Browse {slide.label.toLowerCase()} lots <ArrowUpRight size={15} aria-hidden="true" /></button>}
        </div>
      </div>
      <button type="button" className="mkt-showcase-arrow" data-side="prev" aria-label="Previous crop" onClick={() => go(-1)}><ChevronLeft size={19} aria-hidden="true" /></button>
      <button type="button" className="mkt-showcase-arrow" data-side="next" aria-label="Next crop" onClick={() => go(1)}><ChevronRight size={19} aria-hidden="true" /></button>
    </div>
    <div className="mkt-showcase-bar">
      <div className="mkt-showcase-thumbs" role="tablist" aria-label="Choose showcase crop">
        {CROP_SLIDES.map((item, i) => <button type="button" role="tab" aria-selected={i === index} key={item.key} className={i === index ? "is-active" : ""} onClick={() => setIndex(i)}>
          <SafeImage src={item.image} alt="" width={40} height={40} /><span>{item.label}</span><i aria-hidden="true" />
        </button>)}
      </div>
      <button type="button" className="mkt-showcase-pause" onClick={() => setPaused((value) => !value)} aria-label={paused ? "Play crop showcase" : "Pause crop showcase"} aria-pressed={paused}>
        {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}<span>{paused ? "Play" : "Pause"}</span>
      </button>
    </div>
  </section>;
}

/* ---------- moving price ticker ---------- */

export type TickerItem = { crop: string; market: string; price: number; change: number; image?: string };

function TickerCell({ item, onPick, duplicate = false }: { item: TickerItem; onPick?: (crop: string) => void; duplicate?: boolean }) {
  const inner = <>
    <SafeImage src={item.image ?? cropImage(item.crop)} alt="" width={30} height={30} className="mkt-ticker-thumb" />
    <span className="mkt-ticker-crop">{item.crop}</span>
    <strong>{item.price.toFixed(2)}</strong><small>/kg</small>
    <em data-dir={item.change >= 0 ? "up" : "down"}>{item.change >= 0 ? "▲ +" : "▼ "}{item.change.toFixed(2)}%</em>
  </>;
  if (onPick && !duplicate) return <button type="button" className="mkt-ticker-item" onClick={() => onPick(item.crop)} aria-label={`Filter ${item.crop} lots, ${item.price.toFixed(2)} per kg`}>{inner}</button>;
  return <span className="mkt-ticker-item">{inner}</span>;
}

export function MarketTicker({ items, onPick }: { items: TickerItem[]; onPick?: (crop: string) => void }) {
  if (!items.length) return null;
  return <section className="mkt-ticker" aria-label="Crop price snapshot">
    <div className="mkt-ticker-label"><span className="mkt-live-dot" aria-hidden="true" />Crop pulse</div>
    <div className="mkt-ticker-viewport">
      <div className="mkt-ticker-track">
        <div className="mkt-ticker-group">{items.map((item) => <TickerCell key={item.crop} item={item} onPick={onPick} />)}</div>
        <div className="mkt-ticker-group" aria-hidden="true">{items.map((item) => <TickerCell key={item.crop} item={item} duplicate />)}</div>
      </div>
    </div>
  </section>;
}

/* ---------- interactive trend chart (hover, touch and keyboard) ---------- */

export type ChartPoint = { label: string; value: number };
const W = 760, H = 280, L = 54, R = 18, T = 24, B = 38;
const fmt = (value: number, digits = 2) => value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function TrendChart({ points, unit = "", ariaLabel, emptyText = "No data points are recorded yet." }: {
  points: ChartPoint[]; unit?: string; ariaLabel: string; emptyText?: string;
}) {
  const [hover, setHover] = useState<number>();
  const [keyIndex, setKeyIndex] = useState<number>();
  const gradientId = "mkt-grad-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (!points.length) return <p className="mkt-chart-empty">{emptyText}</p>;
  const values = points.map((point) => point.value);
  const rawMin = Math.min(...values), rawMax = Math.max(...values);
  const span = rawMax - rawMin || Math.max(1, Math.abs(rawMax) * 0.04);
  const min = rawMin - span * 0.1, max = rawMax + span * 0.1;
  const n = points.length;
  const x = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const y = (value: number) => T + ((max - value) / (max - min)) * (H - T - B);
  const line = points.map((point, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(point.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)} ${H - B} L${x(0).toFixed(1)} ${H - B} Z`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({ value: min + (max - min) * fraction, y: y(min + (max - min) * fraction) }));
  const ticks = Array.from(new Set([0, Math.floor((n - 1) / 3), Math.floor(((n - 1) * 2) / 3), n - 1])).filter((i) => i >= 0 && i < n);
  const active = hover ?? keyIndex;
  const activePoint = active !== undefined ? points[active] : undefined;
  const signature = `${points.length}:${points[0].value}:${points[n - 1].value}:${points[0].label}`;
  const locate = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || n < 2) return;
    const viewX = ((event.clientX - rect.left) / rect.width) * W;
    const ratio = Math.max(0, Math.min(1, (viewX - L) / (W - L - R)));
    setHover(Math.round(ratio * (n - 1)));
  };
  const handleKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (n < 2) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setKeyIndex((current) => {
        const from = current ?? (n - 1);
        if (event.key === "Home") return 0;
        if (event.key === "End") return n - 1;
        return Math.max(0, Math.min(n - 1, from + (event.key === "ArrowLeft" ? -1 : 1)));
      });
    }
  };
  return <div className="mkt-chart-shell">
    <svg key={signature} className="mkt-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} tabIndex={0}
      onPointerMove={locate} onPointerDown={locate} onPointerLeave={() => setHover(undefined)}
      onFocus={() => setKeyIndex((current) => current ?? n - 1)} onBlur={() => setKeyIndex(undefined)} onKeyDown={handleKey}>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--action)" stopOpacity="0.36" />
          <stop offset="100%" stopColor="var(--action)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {grid.map((item) => <g key={item.y}>
        <line className="mkt-chart-grid" x1={L} x2={W - R} y1={item.y} y2={item.y} />
        <text className="mkt-chart-axis" x={L - 8} y={item.y + 4} textAnchor="end">{item.value.toFixed(1)}</text>
      </g>)}
      <path className="mkt-chart-area" d={area} fill={`url(#${gradientId})`} />
      <path className="mkt-chart-line" d={line} pathLength={1} />
      {ticks.map((i) => <text key={i} className="mkt-chart-axis" x={x(i)} y={H - 12} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{points[i].label}</text>)}
      {active !== undefined && activePoint && <>
        <line className="mkt-chart-cross" x1={x(active)} x2={x(active)} y1={T} y2={H - B} />
        <circle className="mkt-chart-halo" cx={x(active)} cy={y(activePoint.value)} r="10" />
        <circle className="mkt-chart-point" cx={x(active)} cy={y(activePoint.value)} r="4.5" />
      </>}
    </svg>
    {active !== undefined && activePoint && <div className="mkt-chart-tip" data-side={x(active) > W * 0.66 ? "right" : "left"} style={{ left: `${(x(active) / W) * 100}%` }}>
      <small>{activePoint.label}</small><strong>{fmt(activePoint.value)} <span>{unit}</span></strong>
    </div>}
    <span className="sr-only" aria-live="polite">{activePoint ? `${activePoint.label}: ${fmt(activePoint.value)} ${unit}` : ""}</span>
  </div>;
}

/* ---------- animated horizontal bars for crop / lot mix ---------- */

export type MixBar = { key: string; label: string; value: number; display: string; secondary?: string; image?: string };

export function MixBars({ items, onPick, activeKey, emptyText = "No listings are available to compare yet." }: {
  items: MixBar[]; onPick?: (key: string) => void; activeKey?: string; emptyText?: string;
}) {
  if (!items.length) return <p className="mkt-chart-empty">{emptyText}</p>;
  const max = Math.max(1, ...items.map((item) => item.value));
  return <div className="mkt-mix-bars" role="list">
    {items.map((item, i) => <button type="button" role="listitem" key={item.key} className={"mkt-mix-row" + (activeKey === item.key ? " is-active" : "")}
      disabled={!onPick} aria-pressed={onPick ? activeKey === item.key : undefined} onClick={() => onPick?.(item.key)}>
      {item.image && <SafeImage src={item.image} alt="" width={44} height={44} className="mkt-mix-thumb" />}
      <span className="mkt-mix-label"><strong>{item.label}</strong>{item.secondary && <small>{item.secondary}</small>}</span>
      <span className="mkt-mix-track" aria-hidden="true"><i style={{ "--w": `${(item.value / max) * 100}%`, "--i": i } as CSSProperties} /></span>
      <span className="mkt-mix-value">{item.display}</span>
    </button>)}
  </div>;
}

/* ---------- status donut with optional legend filtering ---------- */

export type DonutSegment = { label: string; value: number; color: string };

export function StatusDonut({ segments, totalLabel = "Total", active, onSelect }: {
  segments: DonutSegment[]; totalLabel?: string; active?: string; onSelect?: (label: string) => void;
}) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const radius = 54, circumference = 2 * Math.PI * radius;
  let cursor = 0;
  const arcs = segments.map((segment) => {
    const fraction = total ? segment.value / total : 0;
    const arc = { ...segment, dash: fraction * circumference, offset: -cursor * circumference };
    cursor += fraction;
    return arc;
  });
  const focused = segments.find((segment) => segment.label === active);
  return <div className="mkt-donut-wrap">
    <div className="mkt-donut">
      <svg viewBox="0 0 160 160" role="img" aria-label={segments.map((segment) => `${segment.label}: ${segment.value}`).join(", ")}>
        <circle cx="80" cy="80" r={radius} className="mkt-donut-track" />
        {total > 0 && arcs.map((arc) => arc.value > 0 && <circle key={arc.label} cx="80" cy="80" r={radius}
          className={"mkt-donut-arc" + (active === arc.label ? " is-active" : "")} stroke={arc.color}
          strokeDasharray={`${arc.dash} ${circumference - arc.dash}`} strokeDashoffset={arc.offset}
          style={{ cursor: onSelect ? "pointer" : "default" }} onClick={() => onSelect?.(arc.label)}>
          <title>{arc.label}: {arc.value}</title>
        </circle>)}
      </svg>
      <div className="mkt-donut-center"><strong>{focused ? focused.value : total}</strong><small>{focused ? focused.label : totalLabel}</small></div>
    </div>
    <div className="mkt-donut-legend">
      {segments.map((segment) => <button type="button" key={segment.label} className="mkt-legend-item" disabled={!onSelect}
        aria-pressed={onSelect ? active === segment.label : undefined} onClick={() => onSelect?.(segment.label)}>
        <i style={{ background: segment.color }} aria-hidden="true" /><span>{segment.label}</span><strong>{segment.value}</strong>
      </button>)}
    </div>
  </div>;
}
