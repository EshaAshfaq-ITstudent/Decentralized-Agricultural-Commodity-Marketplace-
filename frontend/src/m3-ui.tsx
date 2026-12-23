import { useEffect, useRef, useState, type ReactNode } from "react";
import "./m3.css";
import { addressHue, donutSegments, featureRatio, formatDuration, gaugeAngle, riskBand, shortAddress, windowProgress, FEATURE_BASELINE, RISK_BANDS, type StepState, type Tone, fmtEth } from "./payments-view.mjs";

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
export const toneClass = (tone: Tone | string) => "m3-tone-" + tone;

export function Live({ block, ready, now }: { block: number; ready: boolean; now: number }) {
  return <span className="m3-live" role="status" aria-live="off" title="Updates automatically as new blocks arrive">
    <span className={"m3-dot" + (ready ? "" : " off")} aria-hidden="true" />
    {ready ? "Live" : "Reconnecting"} - block {block} - {new Date(now * 1000).toLocaleTimeString()}
  </span>;
}

function useTween(target: number, duration = 650) {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reducedMotion() || from.current === target) { from.current = target; setValue(target); return; }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (time: number) => {
      const t = Math.min(1, (time - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(origin + (target - origin) * eased);
      if (t < 1) frame = requestAnimationFrame(step); else from.current = target;
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); from.current = target; };
  }, [target, duration]);
  return value;
}

/** Counts up to a wei amount, then shows the exact value. */
export function AnimatedEth({ wei }: { wei: bigint }) {
  const eth = useTween(Number(wei) / 1e18);
  const settled = Math.abs(eth - Number(wei) / 1e18) < 1e-9;
  return <>{settled ? fmtEth(wei) : eth.toFixed(3)}</>;
}

export function AnimatedCount({ value }: { value: number }) {
  return <>{Math.round(useTween(value, 500))}</>;
}

export function Kpi({ icon, label, children, unit, hint, tone = "info", attention = false, delay = 0 }: { icon: ReactNode; label: string; children: ReactNode; unit?: string; hint?: ReactNode; tone?: Tone; attention?: boolean; delay?: number }) {
  return <div className={"m3-kpi " + toneClass(tone) + (attention ? " attention" : "")} style={{ animationDelay: delay + "ms" }}>
    <div className="m3-kpi-label">{icon}{label}</div>
    <div className="m3-kpi-value">{children}{unit && <span className="m3-kpi-unit">{unit}</span>}</div>
    {hint && <div className="m3-kpi-hint">{hint}</div>}
  </div>;
}

export function Badge({ tone, children, dot = true }: { tone: Tone | string; children: ReactNode; dot?: boolean }) {
  return <span className={"m3-badge " + toneClass(tone)}>{dot && <i aria-hidden="true" />}{children}</span>;
}

export function Avatar({ address }: { address: string }) {
  return <span className="m3-avatar" aria-hidden="true" style={{ background: "hsl(" + addressHue(address) + " 45% 42%)" }}>{address.slice(2, 4).toUpperCase()}</span>;
}

export function Party({ label, address, you }: { label: string; address: string; you?: boolean }) {
  return <div><dt>{label}</dt><dd><Avatar address={address} /><span className="m3-mono" title={address}>{shortAddress(address)}</span>{you && <span className="m3-chip">You</span>}</dd></div>;
}

export function Tabs<T extends string>({ items, value, onChange, label }: { items: { key: T; label: string; count?: number; hot?: boolean }[]; value: T; onChange: (key: T) => void; label: string }) {
  return <div className="m3-tabs" role="tablist" aria-label={label}>
    {items.map((item) => <button key={item.key} role="tab" className="m3-tab" aria-selected={value === item.key} onClick={() => onChange(item.key)}>
      {item.label}{item.count !== undefined && <span className={"count" + (item.hot && item.count > 0 ? " hot" : "")}>{item.count}</span>}
    </button>)}
  </div>;
}

export function Stepper({ steps }: { steps: { label: string; state: StepState }[] }) {
  const mark = (state: StepState, index: number) => state === "done" ? "\u2713" : state === "alert" ? "!" : state === "skipped" ? "-" : String(index + 1);
  return <ol className="m3-stepper" aria-label="Order progress" style={{ listStyle: "none", padding: 0 }}>
    {steps.map((step, index) => <li key={index} className={"m3-step " + step.state} aria-current={step.state === "current" || step.state === "alert" ? "step" : undefined}>
      <span className="node">{mark(step.state, index)}</span><span>{step.label}</span>
    </li>)}
  </ol>;
}

export function NextAction({ tone, title, detail, deadlineLabel, remaining, start, end, now }: { tone: Tone; title: string; detail: string; deadlineLabel: string; remaining: number; start?: number; end?: number; now: number }) {
  const showBar = deadlineLabel && end !== undefined && start !== undefined;
  const overdue = remaining < 0;
  return <div className={"m3-next " + toneClass(overdue && tone !== "success" ? "warning" : tone)}>
    <div className="m3-row" style={{ justifyContent: "space-between" }}><strong>{title}</strong>{deadlineLabel && <span className="m3-mono">{formatDuration(remaining)}</span>}</div>
    <p>{detail}</p>
    {showBar && <><div className="m3-bar" aria-hidden="true"><span style={{ width: Math.round(windowProgress(start!, end!, now) * 100) + "%" }} /></div>
      <div className="m3-bar-meta"><span>{deadlineLabel}</span><span>{new Date(end! * 1000).toLocaleString()}</span></div></>}
  </div>;
}

export function Timeline({ items }: { items: { key: string; title: string; detail?: string; meta?: ReactNode; tone?: Tone | string }[] }) {
  if (!items.length) return <p className="m3-sub">Nothing recorded yet.</p>;
  return <ol className="m3-timeline">{items.map((item) => <li key={item.key} className={toneClass(item.tone ?? "info")}>
    <span className="pin" aria-hidden="true" /><div><div className="what">{item.title}</div>{item.detail && <div className="meta">{item.detail}</div>}{item.meta && <div className="meta">{item.meta}</div>}</div>
  </li>)}</ol>;
}

export function Empty({ icon, title, text, children }: { icon?: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return <div className="m3-empty">{icon}<strong>{title}</strong>{text && <span>{text}</span>}{children}</div>;
}

export const Skeleton = ({ rows = 3 }: { rows?: number }) => <div className="m3" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="m3-skel" />)}</div>;

// ---------------------------------------------------------------------------- charts (plain SVG, no extra libraries)

function arcPath(cx: number, cy: number, r: number, start: number, end: number) {
  const point = (angle: number) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  const [x1, y1] = point(start), [x2, y2] = point(end);
  return "M " + x1 + " " + y1 + " A " + r + " " + r + " 0 " + (end - start > Math.PI ? 1 : 0) + " 1 " + x2 + " " + y2;
}

export function Donut({ data, centerLabel, centerValue }: { data: { label: string; value: number; color: string }[]; centerLabel: string; centerValue: ReactNode }) {
  const live = data.filter((entry) => entry.value > 0);
  const segments = donutSegments(live.map((entry) => entry.value));
  const total = live.reduce((sum, entry) => sum + entry.value, 0);
  return <div className="m3-donut-wrap">
    <svg className="m3-chart" viewBox="0 0 120 120" role="img" aria-label={"Orders by status, " + total + " in total"}>
      <circle cx="60" cy="60" r="46" fill="none" stroke="var(--elevated)" strokeWidth="16" />
      {segments.map((segment, index) => segment.fraction >= 0.9999
        ? <circle key={index} className="m3-seg" cx="60" cy="60" r="46" fill="none" stroke={live[index].color} strokeWidth="16"><title>{live[index].label}: {segment.value}</title></circle>
        : <path key={index} className="m3-seg" d={arcPath(60, 60, 46, segment.start, segment.end - 0.02)} fill="none" stroke={live[index].color} strokeWidth="16"><title>{live[index].label}: {segment.value}</title></path>)}
      <text x="60" y="58" textAnchor="middle" style={{ font: "700 20px var(--display)", fill: "var(--text)" }}>{centerValue}</text>
      <text x="60" y="73" textAnchor="middle" style={{ font: "500 8px var(--body)", fill: "var(--muted)" }}>{centerLabel}</text>
    </svg>
    <div className="m3-legend">{data.map((entry) => <div key={entry.label} style={{ opacity: entry.value ? 1 : .45 }}><span><i style={{ background: entry.color }} />{entry.label}</span><strong>{entry.value}</strong></div>)}</div>
  </div>;
}

export function Gauge({ score }: { score: number | null }) {
  const band = score === null ? undefined : riskBand(score);
  const point = (value: number, radius: number) => { const angle = Math.PI - (value / 100) * Math.PI; return [100 + radius * Math.cos(angle), 100 - radius * Math.sin(angle)]; };
  const arc = (from: number, to: number) => { const [x1, y1] = point(from, 80), [x2, y2] = point(to, 80); return "M " + x1 + " " + y1 + " A 80 80 0 0 1 " + x2 + " " + y2; };
  const colors = { low: "var(--success)", medium: "var(--warning)", high: "var(--error)" } as const;
  return <div style={{ textAlign: "center" }}>
    <svg className="m3-chart" viewBox="0 0 200 118" role="img" aria-label={score === null ? "No score" : "Risk score " + score + " of 100, " + band!.label}>
      {RISK_BANDS.map((entry, index) => <path key={entry.key} d={arc(index === 0 ? 0 : RISK_BANDS[index - 1].max, Math.min(100, entry.max))} fill="none" stroke={colors[entry.key]} strokeWidth="14" strokeLinecap="butt" opacity=".85" />)}
      <g className="m3-needle" style={{ transform: "rotate(" + gaugeAngle(score ?? 0) + "deg)" }}>
        <line x1="100" y1="100" x2="100" y2="36" stroke="var(--text)" strokeWidth="3" strokeLinecap="round" /><circle cx="100" cy="100" r="6" fill="var(--text)" />
      </g>
    </svg>
    <div className="m3-gauge-value">{score === null ? "-" : Math.round(score * 10) / 10}</div>
    <Badge tone={band?.key === "high" ? "error" : band?.key === "medium" ? "warning" : band ? "success" : "muted"}>{band ? band.label + " risk" : "No score"}</Badge>
  </div>;
}

export function LineChart({ points }: { points: { at: number; score: number; id: string }[] }) {
  if (!points.length) return <Empty title="No scored assessments yet" />;
  const W = 360, H = 150, L = 28, R = 8, T = 8, B = 20;
  const min = points[0].at, span = Math.max(1, points[points.length - 1].at - min);
  const x = (at: number) => points.length === 1 ? (L + W - R) / 2 : L + ((at - min) / span) * (W - L - R);
  const y = (score: number) => T + (1 - score / 100) * (H - T - B);
  const line = points.map((p, i) => (i ? "L" : "M") + x(p.at).toFixed(1) + " " + y(p.score).toFixed(1)).join(" ");
  return <svg className="m3-chart" viewBox={"0 0 " + W + " " + H} role="img" aria-label="Risk score over time">
    {[0, 35, 65, 100].map((tick) => <g key={tick}><line x1={L} x2={W - R} y1={y(tick)} y2={y(tick)} stroke="var(--border)" strokeDasharray={tick === 35 || tick === 65 ? "3 3" : undefined} /><text x={L - 4} y={y(tick) + 3} textAnchor="end" style={{ font: "9px var(--mono)", fill: "var(--muted)" }}>{tick}</text></g>)}
    {points.length > 1 && <path d={line} fill="none" stroke="var(--info)" strokeWidth="2" strokeLinejoin="round" />}
    {points.map((p) => <circle key={p.id} cx={x(p.at)} cy={y(p.score)} r="4" fill={riskBand(p.score).key === "high" ? "var(--error)" : riskBand(p.score).key === "medium" ? "var(--warning)" : "var(--success)"} stroke="var(--surface)" strokeWidth="1.5"><title>{new Date(p.at).toLocaleString() + " - score " + p.score}</title></circle>)}
  </svg>;
}

export function Histogram({ bins }: { bins: number[] }) {
  const max = Math.max(1, ...bins);
  const labels = ["0-20", "20-40", "40-60", "60-80", "80-100"];
  const colors = ["var(--success)", "var(--success)", "var(--warning)", "var(--error)", "var(--error)"];
  return <svg className="m3-chart" viewBox="0 0 260 130" role="img" aria-label="Distribution of risk scores">
    {bins.map((value, i) => { const h = (value / max) * 88; return <g key={i}>
      <rect x={10 + i * 50} y={100 - h} width="38" height={h} rx="5" fill={colors[i]} opacity=".85"><title>{labels[i] + ": " + value}</title></rect>
      <text x={29 + i * 50} y={95 - h} textAnchor="middle" style={{ font: "700 10px var(--mono)", fill: "var(--text)" }}>{value || ""}</text>
      <text x={29 + i * 50} y="116" textAnchor="middle" style={{ font: "9px var(--mono)", fill: "var(--muted)" }}>{labels[i]}</text></g>; })}
  </svg>;
}

export function FeatureBars({ features }: { features: Record<string, number> }) {
  return <div className="m3-list">{Object.keys(FEATURE_BASELINE).filter((key) => key in features).map((key) => {
    const ratio = featureRatio(key, features[key]);
    const tone = ratio >= 3 ? "error" : ratio >= 2 ? "warning" : "info";
    return <div key={key} className={"m3-feature " + toneClass(tone)}>
      <div className="m3-row" style={{ justifyContent: "space-between" }}><span>{FEATURE_BASELINE[key].label}</span><strong className="m3-mono">{Number(features[key]).toFixed(2)} {FEATURE_BASELINE[key].unit}</strong></div>
      <div className="track"><span className="fill" style={{ width: (ratio / 4) * 100 + "%" }} /><span className="mark" style={{ left: "25%" }} title="Typical simulated baseline" /></div>
    </div>;
  })}<p className="m3-sub">The line marks the typical value of the simulated training baseline. It is not a fraud threshold.</p></div>;
}

export function SplitBar({ buyerPct, sellerPct, buyerText, sellerText }: { buyerPct: number; sellerPct: number; buyerText: string; sellerText: string }) {
  return <div className="m3-splitbar" role="img" aria-label={"Buyer " + buyerPct + " percent, seller " + sellerPct + " percent"}>
    <span className="b" style={{ width: buyerPct + "%" }}>{buyerPct >= 18 ? buyerText : ""}</span><span className="s" style={{ width: sellerPct + "%" }}>{sellerPct >= 18 ? sellerText : ""}</span>
  </div>;
}
