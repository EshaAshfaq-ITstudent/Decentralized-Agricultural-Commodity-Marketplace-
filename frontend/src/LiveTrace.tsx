import { useEffect, useState, useSyncExternalStore } from "react";
import { Radar, X } from "lucide-react";
import { snapshot, subscribe, type Target } from "./trace";
import "./dynamic.css";

const nodes: { target: Target; name: string }[] = [{ target: "web", name: "Web & data" }, { target: "api", name: "Services API" }, { target: "chain", name: "Chain RPC" }];

export function LiveTrace() {
  const trace = useSyncExternalStore(subscribe, snapshot);
  const [open, setOpen] = useState(false);
  const done = trace.hops.filter((hop) => hop.ms !== undefined);
  const average = done.length ? Math.round(done.reduce((sum, hop) => sum + hop.ms!, 0) / done.length) : 0;

  // Pointer spotlight on cards: one delegated listener, no per-component changes.
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const card = (event.target as Element | null)?.closest?.<HTMLElement>(".panel");
      if (!card) return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--mx", event.clientX - box.left + "px");
      card.style.setProperty("--my", event.clientY - box.top + "px");
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => document.removeEventListener("pointermove", move);
  }, []);

  return <div className="trace-dock">
    {open && <section id="live-trace" className="trace-panel" aria-label="Live request trace" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <header><strong>Live request trace</strong><button type="button" aria-label="Close live trace" onClick={() => setOpen(false)}><X size={16} /></button></header>
      <div className="trace-route">
        <span className="trace-source">This browser</span>
        {nodes.map(({ target, name }) => {
          const latest = trace.hops.find((hop) => hop.target === target);
          return <div className="trace-lane" key={target} data-state={!latest ? "idle" : latest.ok === undefined ? "wait" : latest.ok ? "ok" : "bad"}>
            <i key={latest?.id} className={latest ? "trace-packet" : undefined} />
            <span>{name}</span>
          </div>;
        })}
      </div>
      <dl className="trace-stats">
        <div><dt>Requests</dt><dd>{trace.total}</dd></div>
        <div><dt>In flight</dt><dd>{trace.pending}</dd></div>
        <div><dt>Recent avg</dt><dd>{average} ms</dd></div>
        <div><dt>Failed</dt><dd>{trace.failed}</dd></div>
      </dl>
      <ol className="trace-log">
        {trace.hops.length === 0 && <li>No requests yet. Open a workspace page.</li>}
        {trace.hops.map((hop) => <li key={hop.id} data-state={hop.ok === undefined ? "wait" : hop.ok ? "ok" : "bad"}>
          <time>{new Date(hop.at).toLocaleTimeString("en-GB")}</time>
          <span title={hop.host + " · " + hop.label}><b>{hop.label}</b><small>{hop.host}</small></span>
          <em>{hop.ok === undefined ? "..." : (hop.status || "offline") + " · " + hop.ms + " ms"}</em>
        </li>)}
      </ol>
    </section>}
    <button type="button" className="trace-toggle" aria-expanded={open} aria-controls="live-trace" onClick={() => setOpen(!open)} data-busy={trace.pending > 0}>
      <Radar size={18} aria-hidden="true" /><span>Live trace</span><b>{trace.total}</b>
    </button>
  </div>;
}
