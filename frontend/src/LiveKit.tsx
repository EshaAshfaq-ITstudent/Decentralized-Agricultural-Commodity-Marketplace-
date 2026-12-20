import { Component, useEffect, useState, type ReactNode } from "react";
import { formatUnits } from "ethers";
import { rpc } from "./chain";
import "./supply-live.css";

/** Tiny animated trend line. Pure SVG, no library. */
export function Sparkline({ values, width = 96, height = 28, tone = "var(--action)", label }: { values: number[]; width?: number; height?: number; tone?: string; label?: string }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
  if (values.length < 2) return <svg className="sc-spark" width={width} height={height} {...a11y} />;
  const min = Math.min(...values), max = Math.max(...values), span = max - min;
  const x = (i: number) => 1 + (i / (values.length - 1)) * (width - 2);
  const y = (v: number) => span === 0 ? height / 2 : height - 2 - ((v - min) / span) * (height - 4);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const last = values.length - 1;
  return <svg className="sc-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ color: tone }} {...a11y}>
    <path className="area" d={`${line} L${x(last).toFixed(1)} ${height} L1 ${height} Z`} />
    <path className="line" d={line} />
    <circle className="dot" cx={x(last)} cy={y(values[last])} r="2.4" /></svg>;
}

export type Pulse = { online: boolean; block?: number; gwei?: number; gasHistory: number[]; seenAt?: number };

/** Real telemetry from the local node: block height and gas price, polled every few seconds. */
export function useChainPulse(ms = 3000): Pulse {
  const [pulse, setPulse] = useState<Pulse>({ online: true, gasHistory: [] });
  useEffect(() => {
    let live = true;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      void Promise.all([rpc.getBlockNumber(), rpc.getFeeData()]).then(([block, fee]) => {
        if (!live) return;
        const gwei = Number(formatUnits(fee.gasPrice ?? 0n, "gwei"));
        setPulse((prev) => ({ online: true, block, gwei, gasHistory: [...prev.gasHistory, gwei].slice(-24),
          seenAt: prev.block !== undefined && prev.block !== block ? Date.now() : prev.seenAt }));
      }).catch(() => { if (live) setPulse((prev) => ({ ...prev, online: false })); });
    };
    poll();
    const timer = window.setInterval(poll, ms);
    return () => { live = false; window.clearInterval(timer); };
  }, [ms]);
  return pulse;
}

/** Hero chip: live block height, gas price trend and time since the newest block. */
export function ChainPulse() {
  const pulse = useChainPulse();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const ago = pulse.seenAt ? Math.max(0, Math.round((now - pulse.seenAt) / 1000)) : undefined;
  return <div className="sc-pulse" data-online={pulse.online} title="Live from the local blockchain node">
    <span className="sc-dot" data-tone={pulse.online ? "ok" : "bad"} aria-hidden="true" />
    {pulse.online ? <>
      <span className="sc-mono">Block <b className="sc-flash" key={pulse.block}>#{pulse.block?.toLocaleString() ?? "..."}</b></span>
      <span className="sc-mono">{pulse.gwei === undefined ? "..." : pulse.gwei.toFixed(2)} gwei</span>
      <Sparkline values={pulse.gasHistory} width={56} height={18} />
      {ago !== undefined && <span className="sc-mono sc-muted">new block {ago}s ago</span>}</> :
      <span className="sc-mono">Node offline</span>}
  </div>;
}

/** Safety net: if a live panel ever fails to render, only that panel shows a message. The rest of the page keeps working. */
export class LiveBoundary extends Component<{ name: string; children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(`[AgroTrust] ${this.props.name} failed:`, error); }
  render() {
    return this.state.error
      ? <p className="sc-note" data-tone="warn" role="alert">{this.props.name} could not be displayed ({this.state.error.message}). The rest of the page is unaffected.</p>
      : this.props.children;
  }
}
