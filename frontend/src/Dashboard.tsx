import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { sections, useActivity, words, type Activity } from "./activity";
import { Sparkline, useChainPulse } from "./LiveKit";

/** Number that counts smoothly to each new value. */
function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current, began = performance.now();
    let frame = 0;
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - began) / 600));
      from.current = Math.round(start + (value - start) * t);
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toLocaleString()}</>;
}

const eventsFor = (activity: Activity, contracts: string[]) => activity.events.filter((event) => contracts.includes(event.contract));
const deployed = (activity: Activity, contracts: string[]) => contracts.some((name) => activity.contracts.includes(name));
const offlineText = "Chain not reachable. Start the local Hardhat node and deploy the contracts.";

/** Small live bar under each page heading. */
export function SectionStrip() {
  const { pathname } = useLocation();
  const activity = useActivity();
  const section = sections.find((item) => item.paths.some((path) => pathname === path || pathname.startsWith(path + "/")));
  if (!section) return null;
  const events = eventsFor(activity, section.contracts);
  return <div className="live-strip" data-state={activity.status}>
    <i aria-hidden="true" />
    {activity.status !== "live" ? <span>{activity.status === "loading" ? "Connecting to chain..." : offlineText}</span>
      : !deployed(activity, section.contracts) ? <span>Block #{activity.block} · Contracts for this section are not deployed</span>
      : <><span>Block <b key={activity.block}>#{activity.block}</b></span>
        <span><b><Count value={events.length} /></b> on-chain events</span>
        <span>{events[0] ? <>Latest: <b key={events[0].key}>{words(events[0].name)}</b> at block {events[0].block}</> : "Waiting for the first event"}</span></>}
    <Link to="/dashboard">Dashboard</Link>
  </div>;
}

export function Dashboard() {
  const activity = useActivity();
  const pulse = useChainPulse();
  const [filter, setFilter] = useState("All");
  const unique = [...new Set(activity.events.map((event) => event.tx))].length;
  const chosen = sections.find((item) => item.title === filter);
  const feed = chosen ? eventsFor(activity, chosen.contracts) : activity.events;
  const cards = sections.map((section) => ({ ...section, events: eventsFor(activity, section.contracts) }));
  const busiest = Math.max(1, ...cards.map((card) => card.events.length));
  const recent = Array.from({ length: 24 }, (_, i) => activity.events.filter((event) => event.block === activity.block - 23 + i).length);
  const live = activity.status === "live";

  return <div className="dash">
    {activity.status === "offline" && <p className="notice" role="status">{offlineText}</p>}
    <div className="dash-kpis">
      {[["Latest block", activity.block], ["Contract events", activity.events.length], ["Transactions with events", unique], ["Contracts deployed", activity.contracts.length]].map(([label, value]) =>
        <article className="panel" key={label}><span>{label}</span><strong>{live ? <Count value={value as number} /> : "-"}</strong></article>)}
    </div>
    <div className="dash-row">
      <article className="panel"><h2>Network pulse</h2>
        <p className="dash-big">{pulse.online && pulse.gwei !== undefined ? pulse.gwei.toFixed(2) + " gwei" : "-"}</p><span className="muted">Current gas price</span>
        <Sparkline values={pulse.gasHistory} width={260} height={56} label="Recent gas price" /></article>
      <article className="panel"><h2>Events in the last 24 blocks</h2>
        <div className="dash-bars" role="img" aria-label={recent.reduce((a, b) => a + b, 0) + " events in the last 24 blocks"}>
          {recent.map((count, i) => <i key={i} title={count + " events"} style={{ height: 6 + count / Math.max(1, ...recent) * 94 + "%" }} />)}
        </div></article>
    </div>
    <div className="dash-modules">
      {cards.map((card) => <article className="panel" key={card.title}>
        <header><h2>{card.title}</h2><strong>{live && deployed(activity, card.contracts) ? <Count value={card.events.length} /> : "-"}</strong></header>
        <div className="dash-meter"><i style={{ width: card.events.length / busiest * 100 + "%" }} /></div>
        <p className="muted">{!live ? "Waiting for chain" : !deployed(activity, card.contracts) ? "Not deployed" : card.events[0] ? words(card.events[0].name) + " · block " + card.events[0].block : "No events yet"}</p>
        {card.title === "Risk review" && <p className="muted">Counts escrow and dispute events. Risk scores need reviewer sign-in.</p>}
        <Link className="table-link" to={card.to}>Open {card.title.toLowerCase()}</Link>
      </article>)}
    </div>
    <article className="panel"><header className="dash-feed-head"><h2>Live activity</h2>
      <select aria-label="Filter activity" value={filter} onChange={(event) => setFilter(event.target.value)}>{["All", ...sections.filter((s) => s.title !== "Risk review").map((s) => s.title)].map((title) => <option key={title}>{title}</option>)}</select></header>
      {feed.length === 0 ? <p className="muted">No confirmed contract events yet. New transactions appear here automatically.</p>
        : <ol className="dash-feed">{feed.slice(0, 20).map((event) => <li key={event.key}><b>{words(event.name)}</b><span>{words(event.contract)}</span><span>Block {event.block}</span><code title={event.tx}>{event.tx.slice(0, 10)}...{event.tx.slice(-6)}</code></li>)}</ol>}
    </article>
  </div>;
}
