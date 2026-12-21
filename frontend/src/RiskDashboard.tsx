import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, ClipboardCheck, Flag, Gauge as GaugeIcon, Inbox, ShieldAlert, TriangleAlert } from "lucide-react";
import { useApi } from "./api";
import { riskBand, summarizeRisk, shortAddress } from "./payments-view.mjs";
import { AnimatedCount, Badge, Donut, Empty, Gauge, Histogram, Kpi, LineChart, Skeleton, Tabs, Timeline, FeatureBars } from "./m3-ui";

type Assessment = { id: string; orderId: string; requestedBy: string; features: Record<string, number>; status: string; riskScore: number | null; flagged: boolean | null;
  modelVersion: string | null; reasons: string[]; review: "PENDING" | "CLEARED" | "ESCALATED"; reviewedBy: string | null; reviewNote: string | null; reviewedAt: string | null; createdAt: string };
type Audit = { id: string; actor: string; action: string; entity: string; entityId: string; createdAt: string };
const AUDIT_TITLES: Record<string, string> = { "payment-events.recorded": "Payment events recorded", "evidence.uploaded": "Evidence uploaded", "risk.assessed": "Risk assessed", "risk.reviewed": "Risk reviewed" };
const reviewTone = { PENDING: "warning", CLEARED: "success", ESCALATED: "error" } as const;

export function RiskDashboard() {
  const api = useApi();
  const [items, setItems] = useState<Assessment[]>();
  const [audit, setAudit] = useState<Audit[]>([]);
  const [tab, setTab] = useState<"PENDING" | "ESCALATED" | "CLEARED" | "ALL">("PENDING");
  const [selected, setSelected] = useState("");
  const [orderId, setOrderId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(0);
  const loading = useRef(false);
  const touched = useRef(false);

  async function load() {
    if (!api.session || loading.current) return;
    loading.current = true;
    try {
      const [rows, log] = await Promise.all([api.request<Assessment[]>("/risk/assessments"), api.request<Audit[]>("/audit")]);
      setItems(rows); setAudit(log); setForbidden(false); setError(""); setUpdatedAt(Date.now());
      // First view: open on "All" when nothing awaits review, so the list is never empty while assessments exist.
      if (!touched.current) { touched.current = true; if (rows.length && !rows.some((row) => row.review === "PENDING")) setTab("ALL"); }
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      if (/reviewer/i.test(message)) setForbidden(true); else setError(message);
      setItems((current) => current ?? []);
    } finally { loading.current = false; }
  }
  useEffect(() => {
    if (!api.session) return;
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => window.clearInterval(timer);
  }, [api.session]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = items ?? [];
  const stats = useMemo(() => summarizeRisk(rows), [rows]);
  const list = rows.filter((row) => tab === "ALL" || row.review === tab);
  const current = rows.find((row) => row.id === selected) ?? list[0];

  async function task(work: () => Promise<void>) {
    setBusy(true); setError("");
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); } finally { setBusy(false); }
  }
  const assess = () => task(async () => { const created = await api.request<Assessment>("/risk/assess", "POST", { orderId }); setOrderId(""); setSelected(created.id); setTab("ALL"); await load(); });
  const review = (decision: "CLEARED" | "ESCALATED") => task(async () => { if (!current) return; await api.request("/risk/assessments/" + current.id + "/review", "POST", { decision, note }); setNote(""); await load(); });

  if (!api.session) return <div className="m3-card"><Empty icon={<ShieldAlert size={30} />} title="Reviewer sign-in" text="Risk review is for authorized arbitrators and the escrow administrator. Sign in with your wallet to continue.">
    <button className="primary" disabled={busy} onClick={() => void task(api.signIn)}>Sign in with your wallet</button>{error && <span role="alert" className="m3-sub">{error}</span>}</Empty></div>;
  if (forbidden) return <div className="m3-card"><Empty icon={<ShieldAlert size={30} />} title="This wallet is not an authorized reviewer" text="Ask the administrator to authorize it as an arbitrator, then sign in again."><button className="secondary" onClick={api.signOut}>Sign out</button></Empty></div>;

  return <div className="m3">
    <div className="m3-head"><p className="m3-sub" style={{ margin: 0, maxWidth: "46rem" }}>Scores are advisory and never block trading or move funds. A reviewer's decision is stored separately from the original score. Figures cover the latest 100 assessments.</p>
      <span className="m3-live" role="status"><span className={"m3-dot" + (error ? " off" : "")} aria-hidden="true" />{error ? "Update failed" : "Live"} - {updatedAt ? new Date(updatedAt).toLocaleTimeString() : "loading"}</span></div>
    {error && <div className="m3-alert" role="alert">{error}</div>}

    {items === undefined ? <Skeleton rows={3} /> : <>
      <div className="m3-kpis">
        <Kpi icon={<ClipboardCheck size={14} />} label="Assessed" tone="info" hint={stats.unavailable ? stats.unavailable + " without a model result" : "All scored"}><AnimatedCount value={stats.total} /></Kpi>
        <Kpi icon={<GaugeIcon size={14} />} label="Average score" tone={stats.average === null ? "muted" : riskBand(stats.average).key === "high" ? "error" : riskBand(stats.average).key === "medium" ? "warning" : "success"} hint="Of scored assessments">{stats.average === null ? "-" : (Math.round(stats.average * 10) / 10).toString()}</Kpi>
        <Kpi icon={<Flag size={14} />} label="Flagged" tone={stats.flagged ? "warning" : "muted"} hint="Above the alert threshold"><AnimatedCount value={stats.flagged} /></Kpi>
        <Kpi icon={<TriangleAlert size={14} />} label="Awaiting review" tone={stats.pending ? "warning" : "muted"} attention={stats.pending > 0} hint={stats.escalated + " escalated, " + stats.cleared + " cleared"}><AnimatedCount value={stats.pending} /></Kpi>
      </div>

      <div className="m3-grid-2">
        <section className="m3-card" aria-labelledby="trend"><h2 id="trend">Score trend</h2><p className="m3-sub">Each dot is one assessment. Dashed lines mark the medium and high bands.</p><div style={{ marginTop: ".6rem" }}><LineChart points={stats.trend} /></div></section>
        <section className="m3-card" aria-labelledby="dist"><h2 id="dist">Score distribution</h2><p className="m3-sub">How many assessments fall in each score range.</p><div style={{ marginTop: ".6rem" }}><Histogram bins={stats.bins} /></div></section>
        <section className="m3-card" aria-labelledby="bands"><h2 id="bands">Risk bands</h2><div style={{ marginTop: ".6rem" }}><Donut centerLabel="scored" centerValue={stats.scored} data={[{ label: "Low", value: stats.bands.low, color: "#2f7d4f" }, { label: "Medium", value: stats.bands.medium, color: "#d0983b" }, { label: "High", value: stats.bands.high, color: "#c0494d" }]} /></div></section>
      </div>

      <section className="m3-card" aria-labelledby="run"><h2 id="run">Assess an escrow order</h2><p className="m3-sub">Features are built from confirmed chain data and sent to the risk service.</p>
        <form className="m3-row" style={{ marginTop: ".6rem", alignItems: "flex-end" }} onSubmit={(event) => { event.preventDefault(); void assess(); }}>
          <label className="m3-field">Order ID<input inputMode="numeric" value={orderId} onChange={(event) => setOrderId(event.target.value.trim())} style={{ width: "8rem" }} /></label><button className="primary" disabled={busy || !orderId}>Run assessment</button></form></section>

      <div className="m3-split">
        <section className="m3-card" aria-labelledby="detail">
          {!current ? <Empty icon={<Inbox size={28} />} title="No assessment selected" text="Run an assessment or pick one from the list." /> : <div className="m3">
            <div className="m3-head"><h2 id="detail">Order #{current.orderId}</h2><div className="m3-row"><Badge tone={reviewTone[current.review]}>{current.review === "PENDING" ? "Awaiting review" : current.review === "CLEARED" ? "Cleared" : "Escalated"}</Badge>{current.flagged && <Badge tone="warning">Flagged</Badge>}</div></div>
            <div className="m3-grid-2">
              <div>{current.status === "ok" ? <Gauge score={current.riskScore} /> : <Empty icon={<ShieldAlert size={28} />} title="Model unavailable" text="No score was produced. Trading and settlement are not affected." />}</div>
              <div><h3 style={{ marginBottom: ".5rem" }}>Why</h3>{current.reasons.length ? <div className="m3-row">{current.reasons.map((reason) => <span key={reason} className="m3-chip">{reason}</span>)}</div> : <p className="m3-sub">No single feature stands far outside the typical range.</p>}
                <p className="m3-sub" style={{ marginTop: ".6rem" }}>{current.modelVersion ?? "No model"} - {new Date(current.createdAt).toLocaleString()} - requested by {shortAddress(current.requestedBy)}</p></div>
            </div>
            <div><h3 style={{ marginBottom: ".5rem" }}>Inputs</h3><FeatureBars features={current.features} /></div>
            {current.review === "PENDING" ? <div className="m3-next m3-tone-action"><strong>Reviewer decision</strong>
              <label style={{ display: "grid", gap: ".3rem" }}>Note (required)<input maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
              <div className="m3-row"><button className="secondary" disabled={busy || !note.trim()} onClick={() => void review("CLEARED")}>Clear</button><button className="primary" disabled={busy || !note.trim()} onClick={() => void review("ESCALATED")}>Escalate</button></div></div>
              : <div className={"m3-next m3-tone-" + (current.review === "CLEARED" ? "success" : "error")}><strong>{current.review === "CLEARED" ? "Cleared" : "Escalated"} by {shortAddress(current.reviewedBy ?? "")}</strong><p>{current.reviewNote}</p></div>}
          </div>}
        </section>
        <aside className="m3-card" aria-labelledby="queue"><h2 id="queue">Assessments</h2>
          <div style={{ margin: ".75rem 0" }}><Tabs label="Review status" value={tab} onChange={(key) => { touched.current = true; setTab(key); }} items={[{ key: "PENDING", label: "Pending", count: stats.pending, hot: true }, { key: "ESCALATED", label: "Escalated", count: stats.escalated }, { key: "CLEARED", label: "Cleared", count: stats.cleared }, { key: "ALL", label: "All" }]} /></div>
          {list.length === 0 ? <Empty icon={<Inbox size={26} />} title="Nothing here" /> : <div className="m3-list" style={{ maxHeight: "34rem", overflow: "auto" }}>{list.map((row) => <button key={row.id} className="m3-item" aria-current={current?.id === row.id} onClick={() => setSelected(row.id)}>
            <span className="m3-row" style={{ justifyContent: "space-between" }}><strong>Order #{row.orderId}</strong><Badge tone={row.status !== "ok" ? "muted" : riskBand(row.riskScore ?? 0).key === "high" ? "error" : riskBand(row.riskScore ?? 0).key === "medium" ? "warning" : "success"}>{row.status === "ok" ? "Score " + row.riskScore : "No score"}</Badge></span>
            <span className="m3-sub">{new Date(row.createdAt).toLocaleString()}</span></button>)}</div>}
        </aside>
      </div>

      <section className="m3-card" aria-labelledby="audit"><h2 id="audit"><Activity size={15} style={{ display: "inline", marginRight: ".35rem" }} />Audit log</h2><p className="m3-sub">Every recorded action, newest first.</p>
        <div style={{ marginTop: ".75rem", maxHeight: "20rem", overflow: "auto" }}><Timeline items={audit.map((entry) => ({ key: entry.id, tone: entry.action.startsWith("risk") ? "warning" : entry.action.startsWith("evidence") ? "info" : "success",
          title: AUDIT_TITLES[entry.action] ?? entry.action, detail: entry.entity + " " + entry.entityId.slice(0, 12) + " by " + shortAddress(entry.actor), meta: new Date(entry.createdAt).toLocaleString() }))} /></div></section>
    </>}
  </div>;
}
