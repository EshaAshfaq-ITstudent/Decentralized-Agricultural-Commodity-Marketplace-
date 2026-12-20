import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Activity, FileCheck2, Gauge, Truck } from "lucide-react";
import type { Signer } from "ethers";
import { ConfirmAction } from "./ConfirmAction";
import { useOwnWallet } from "./agroWallet";
import { LiveRoute, ShipmentLive } from "./LiveBoards";
import { LiveBoundary } from "./LiveKit";
import { ScPage, SyncRing, CopyButton, HashText, Hero, Kpis, Notice, RiskGauge, StatusPill, StepTimeline, WalletGate, delay } from "./SupplyUI";
import { api, contracts, explain, label, same, send, short, toRef, type Lot, type Prediction, type ShipmentRow } from "./supply";

type Pending = { title: string; text: string; run: () => Promise<void> };
type Proof = { submitted: boolean; stored?: boolean; intact?: boolean; tampered?: boolean; onChainHash?: string; storedHash?: string; recomputedHash?: string; message?: string };
const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const zero = "0x0000000000000000000000000000000000000000";

function DelayRisk({ shipment }: { shipment: ShipmentRow }) {
  const [result, setResult] = useState<Prediction>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [weightNote, setWeightNote] = useState("");
  useEffect(() => {
    let active = true;
    const dispatched = new Date(shipment.createdAt);
    setBusy(true);
    setError("");
    setResult(undefined);
    setWeightNote("checking inventory");
    const forecast = async () => {
      const lots = await api<Lot[]>("/inventory");
      const weightKg = lots.find((lot) => lot.lotRef === shipment.lotRef)?.quantityKg;
      if (!active) return;
      const actualWeight = Number.isSafeInteger(weightKg) && Number(weightKg) > 0;
      const sourceWeightT = actualWeight ? Number(weightKg) / 1000 : 22;
      const weightT = Math.max(0.1, Math.min(60, sourceWeightT));
      setWeightNote(actualWeight
        ? `${weightT.toLocaleString(undefined, { maximumFractionDigits: 2 })} t from the inventory record${weightT === sourceWeightT ? "" : " (within model limits)"}`
        : "22 t assumed; no matching inventory weight is visible");
      return api<Prediction>("/predict/delivery", { method: "POST", body: {
        distance_km: 420, weight_t: weightT, dispatch_hour: dispatched.getHours(), day_of_week: (dispatched.getDay() + 6) % 7,
        month: dispatched.getMonth() + 1, carrier_delay_rate: 0.25, carrier_trips: 120, road_quality: 1, weather_severity: 0,
      } });
    };
    void forecast().then((prediction) => { if (active && prediction) setResult(prediction); })
      .catch((failure) => { if (active) setError(explain(failure)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [shipment.id, shipment.createdAt, shipment.lotRef]);

  return <section className="sc-panel" aria-label="Delivery delay prediction">
    <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
      <h2><Gauge size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Automatic delay forecast</h2>
      <span className="sc-pill" data-tone={error ? "warn" : "ok"}>{busy ? "Updating" : error ? "Unavailable" : "Automatic"}</span>
    </header>
    <p className="sc-muted">Advisory forecast for shipment {short(shipment.orderRef, 8, 4)}. It runs when the selected shipment changes and never changes shipment status. Weight: {weightNote || "checking inventory"}; other assumptions: 420 km, carrier history 0.25/120 trips, fair roads and clear weather.</p>
    <div className="sc-split" style={{ gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)" }} aria-live="polite">
      {error && <p className="sc-note" data-tone="warn" role="alert">{error}. Shipment tracking continues without the estimate.</p>}
      {busy && !result && !error && <p className="sc-empty">Calculating forecast automatically...</p>}
      {result && <>
        <div className="sc-form">
          <RiskGauge probability={result.delay_probability} level={result.risk_level} />
          <p style={{ textAlign: "center" }}><strong>{result.risk_level}</strong> delay risk</p>
        </div>
        <div className="sc-form">
          <p>Planned <span className="sc-mono">{result.planned_hours} h</span>, estimated <strong className="sc-mono">{result.estimated_hours} h</strong> (tree spread {result.estimated_hours_p10}-{result.estimated_hours_p90} h)</p>
          <div className="sc-range" aria-hidden="true"><i style={{ left: (result.estimated_hours_p10 / (Math.max(result.estimated_hours_p90, 1) * 1.25)) * 100 + "%", width: ((result.estimated_hours_p90 - result.estimated_hours_p10) / (Math.max(result.estimated_hours_p90, 1) * 1.25)) * 100 + "%" }} /></div>
          <p className="sc-muted sc-mono">{result.model_version} | {new Date(result.timestamp).toLocaleString()}</p>
          <p className="sc-note" data-tone="warn">{result.limitations}</p>
        </div>
      </>}
    </div>
  </section>;
}

function Console() {
  const wallet = useOwnWallet();
  const [list, setList] = useState<ShipmentRow[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<ShipmentRow>();
  const [pendingCustodian, setPendingCustodian] = useState("");
  const [manager, setManager] = useState(false);
  const [canMock, setCanMock] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [proofHash, setProofHash] = useState("");
  const [proof, setProof] = useState<Proof>();
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<"status" | "order">("status");

  const refresh = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const [rows, { receipts, supply, escrow }] = await Promise.all([api<ShipmentRow[]>("/shipments"), contracts()]);
      setList(rows);
      setManager(await receipts.managers(wallet.address));
      setCanMock(!!escrow);
      const chosen = selected || rows[0]?.id || "";
      if (!selected && chosen) setSelected(chosen);
      if (chosen) {
        const row = await api<ShipmentRow>("/shipments/" + chosen);
        setDetail(row);
        const state = await supply.getShipment(row.chainShipmentId);
        setPendingCustodian(state.pendingCustodian === zero ? "" : String(state.pendingCustodian));
      } else setDetail(undefined);
      setError("");
      setLastUpdated(new Date());
    } catch (failure) { setError(explain(failure)); }
    finally { setLoading(false); }
  }, [wallet.address, selected]);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 5000); return () => window.clearInterval(timer); }, [refresh]);
  useEffect(() => { setProof(undefined); setProofHash(""); }, [selected]);

  const ask = (title: string, text: string, run: () => Promise<void>) => setPending({ title, text, run });
  async function act(run: () => Promise<void>, done: string) {
    setBusy(true); setNotice("");
    try { await run(); setNotice(done); await refresh(); }
    catch (failure) { setNotice(explain(failure)); }
    finally { setBusy(false); }
  }
  /** Sign a contract call, then ask the API to record the confirmed transaction. */
  const step = (shipment: ShipmentRow, call: (supply: Awaited<ReturnType<typeof contracts>>["supply"]) => Promise<{ hash: string; wait: () => Promise<unknown> }>) =>
    send(async (signer: Signer) => call((await contracts(signer)).supply), setNotice)
      .then((hash) => api(`/shipments/${shipment.id}/sync`, { method: "POST", body: { transactionHash: hash } }));

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), reset = event.currentTarget;
    ask("Create shipment", `Dispatch order ${field(form, "order")} with receipt #${field(form, "receipt")}. The contract refuses unfunded orders and receipts not reserved for that order.`, () => act(async () => {
      const hash = await send(async (signer) => (await contracts(signer)).supply.createShipment(toRef(field(form, "order")), BigInt(field(form, "receipt")), field(form, "carrier"), field(form, "buyer")), setNotice);
      const created = await api<ShipmentRow>("/shipments", { method: "POST", body: { transactionHash: hash } });
      setSelected(created.id); reset.reset();
    }, "Shipment created and recorded."));
  }

  const s = detail;
  const me = wallet.address;
  const isCarrier = !!s && same(s.carrier, me);
  const isCustodian = !!s && same(s.custodian, me);
  const isBuyer = !!s && same(s.buyer, me);
  const counts = (status: string) => list.filter((row) => row.status === status).length;
  const history = s?.events ? [...s.events].reverse() : [];
  const queryFilter = query.trim().toLowerCase();
  const visibleList = (queryFilter ? list.filter((row) => [row.status, row.orderRef, row.lotRef].some((value) => value.toLowerCase().includes(queryFilter))) : list)
    .slice()
    .sort((a, b) => sortKey === "order" ? a.orderRef.localeCompare(b.orderRef) : a.status.localeCompare(b.status));

  async function upload(file: File | undefined) {
    if (!s || !file) return;
    await act(async () => { setProofHash((await api<{ hash: string }>(`/shipments/${s.id}/proof`, { method: "PUT", file })).hash); }, "Proof file stored. Its hash is ready to submit with the delivery.");
  }

  return <>
    <Hero kicker={loading ? "Syncing shipments" : "Live checkpoint feed"} title="Shipment tracking" tone={error ? "bad" : "ok"}>
      <div className="sc-form" style={{ justifyItems: "end", gap: ".35rem" }}>
        <span className="sc-pill" data-tone="info">{manager ? "Warehouse manager" : isCarrier || isCustodian ? "Carrier" : isBuyer ? "Buyer" : "Participant"}</span>
        {lastUpdated && <small className="sc-muted sc-mono"><SyncRing stamp={lastUpdated} seconds={5} /> Updated {lastUpdated.toLocaleTimeString()}</small>}
      </div></Hero>
    <Kpis items={[{ label: "Shipments", value: list.length }, { label: "In transit", value: counts("IN_TRANSIT") + counts("COLLECTED") }, { label: "Awaiting acceptance", value: counts("DELIVERED") },
      { label: "Accepted", value: counts("ACCEPTED") }, { label: "Disputed", value: counts("DISPUTED") }]} ready={!loading && !error} />
    <LiveBoundary name="The live fleet board"><ShipmentLive list={list} selected={selected} onSelect={setSelected} ready={!loading && !error} /></LiveBoundary>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}

    {manager && <section className="sc-panel"><h2><Truck size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Dispatch a funded order</h2>
      <form className="sc-form" onSubmit={create} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))" }}>
        <label>Order reference<input name="order" required /></label><label>Receipt ID (reserved for this order)<input name="receipt" type="number" min="1" required /></label>
        <label>Carrier wallet<input name="carrier" required pattern="0x[0-9a-fA-F]{40}" /></label><label>Buyer wallet<input name="buyer" required pattern="0x[0-9a-fA-F]{40}" /></label>
        <div className="sc-actions" style={{ alignItems: "end", gridColumn: "1 / -1" }}><button className="primary sc-btn" disabled={busy}>Create shipment</button>
          {canMock && <button type="button" className="secondary sc-btn" disabled={busy} title="Local test escrow only" onClick={(event) => {
            const order = (event.currentTarget.form?.elements.namedItem("order") as HTMLInputElement | null)?.value.trim();
            if (!order) { setNotice("Enter the order reference first."); return; }
            void act(async () => { await send(async (signer) => (await contracts(signer)).escrow!.setFunded(toRef(order), true), setNotice); }, "Order flagged as funded in the LOCAL test escrow.");
          }}>Mark funded (local test escrow)</button>}</div></form></section>}

    <div className="sc-split">
      <section className="sc-panel"><h2>Shipments</h2>
        {loading ? <div className="skeleton" role="status" aria-label="Loading shipments" /> : !list.length ? <p className="sc-empty">No shipments involve this wallet yet.</p> :
          <>
            <div className="sc-tools">
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search status, order or lot" aria-label="Search shipments" />
              <select value={sortKey} onChange={(event) => setSortKey(event.target.value as "status" | "order")} aria-label="Sort shipments">
                <option value="status">Sort: status</option>
                <option value="order">Sort: order</option>
              </select>
            </div>
            {!visibleList.length ? <p className="sc-empty">No shipments match your search.</p> :
              <ul className="sc-feed" style={{ maxHeight: "30rem" }}>{visibleList.map((row, i) => <li key={row.id} style={delay(i)}>
            <button className="sc-link" style={{ textAlign: "left", textDecoration: row.id === selected ? "underline" : "none" }} onClick={() => setSelected(row.id)} aria-current={row.id === selected}>Shipment #{row.chainShipmentId}</button>
            <StatusPill status={row.status} /><HashText value={row.lotRef} compact /></li>)}</ul>}
          </>
        }
      </section>

      {s ? <section className="sc-panel" aria-label="Shipment detail">
        <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}><h2>Shipment #{s.chainShipmentId}</h2><StatusPill status={s.status} /></header>
        <StepTimeline status={s.status} />
        <LiveBoundary name="The live route map"><LiveRoute shipment={s} /></LiveBoundary>
        <dl className="sc-form" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))" }}>
          <div><dt>Lot</dt><dd><HashText value={s.lotRef} compact /> <CopyButton text={s.lotRef} name="lot reference" /> <a className="table-link" href={"/passport/" + s.lotRef}>QR passport</a></dd></div>
          <div><dt>Order</dt><dd><HashText value={s.orderRef} compact /></dd></div>
          <div><dt>Carrier</dt><dd className="sc-mono">{short(s.carrier, 8, 6)}</dd></div>
          <div><dt>Current custodian</dt><dd className="sc-mono">{s.custodian ? short(s.custodian, 8, 6) : "Warehouse"}</dd></div></dl>

        <div className="sc-actions" style={{ marginTop: ".8rem" }}>
          {isCarrier && s.status === "ASSIGNED" && <button className="primary sc-btn" disabled={busy} onClick={() => ask("Collect goods", "You confirm you have taken custody. This also redeems the warehouse receipt.", () => act(async () => { await step(s, (c) => c.collect(BigInt(s.chainShipmentId), toRef("collected-" + s.id))); }, "Goods collected. Receipt redeemed."))}>Collect goods</button>}
          {pendingCustodian && same(pendingCustodian, me) && <button className="primary sc-btn" disabled={busy} onClick={() => ask("Accept custody", "You become responsible for the goods from this moment.", () => act(async () => { await step(s, (c) => c.acceptCustody(BigInt(s.chainShipmentId), toRef("custody-accepted-" + Date.now()))); }, "Custody accepted."))}>Accept custody hand-over</button>}
          {isBuyer && s.status === "DELIVERED" && <button className="primary sc-btn" disabled={busy} onClick={() => ask("Accept delivery", "Accepting is final and signals the escrow module that settlement may proceed.", () => act(async () => { await step(s, (c) => c.acceptDelivery(BigInt(s.chainShipmentId))); }, "Delivery accepted."))}>Accept delivery</button>}
        </div>
        {isCustodian && (s.status === "COLLECTED" || s.status === "IN_TRANSIT") && <div className="sc-split" style={{ marginTop: ".8rem" }}>
          <form className="sc-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget), reset = event.currentTarget;
            ask("Record checkpoint", "Checkpoint: " + field(form, "place"), () => act(async () => { await step(s, (c) => c.recordCheckpoint(BigInt(s.chainShipmentId), toRef(field(form, "place")))); reset.reset(); }, "Checkpoint recorded.")); }}>
            <label>Checkpoint (place or note)<input name="place" required maxLength={120} /></label><button className="secondary sc-btn" disabled={busy}>Record checkpoint</button></form>
          <form className="sc-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget), reset = event.currentTarget;
            ask("Propose custody hand-over", "The receiving carrier must accept before custody changes.", () => act(async () => { await step(s, (c) => c.proposeCustody(BigInt(s.chainShipmentId), field(form, "to"), toRef("handover-" + Date.now()))); reset.reset(); }, "Hand-over proposed."))}}>
            <label>Receiving carrier wallet<input name="to" required pattern="0x[0-9a-fA-F]{40}" /></label><button className="secondary sc-btn" disabled={busy}>Propose hand-over</button></form>
          <div className="sc-form"><label>Proof of delivery (PDF, JPEG, PNG or WebP, max 5 MiB)<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => { void upload(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
            {proofHash && <p className="sc-mono" style={{ overflowWrap: "anywhere" }}>Hash <HashText value={proofHash} compact /></p>}
            <button className="primary sc-btn" disabled={busy || !proofHash || s.status !== "IN_TRANSIT"} onClick={() => ask("Submit delivery", "Records the proof hash on chain and asks the buyer to accept or dispute.", () => act(async () => { await step(s, (c) => c.submitDelivery(BigInt(s.chainShipmentId), proofHash)); }, "Delivery submitted."))}>Submit delivery</button>
            {s.status === "COLLECTED" && <p className="sc-muted">Record at least one checkpoint before submitting delivery.</p>}</div></div>}
        {isBuyer && s.status === "DELIVERED" && <form className="sc-form" style={{ marginTop: ".8rem" }} onSubmit={(event) => { event.preventDefault(); const reason = field(new FormData(event.currentTarget), "reason");
          ask("Dispute delivery", "A dispute freezes ordinary settlement until the arbitrator decides.", () => act(async () => { await step(s, (c) => c.disputeDelivery(BigInt(s.chainShipmentId), toRef(reason))); }, "Delivery disputed.")); }}>
          <label>Dispute reason<input name="reason" required maxLength={200} /></label><button className="secondary sc-btn" disabled={busy}>Dispute delivery</button></form>}

        {s.proofHash && <div style={{ marginTop: "1rem" }}><button className="secondary sc-btn" disabled={busy} onClick={() => void api<Proof>(`/shipments/${s.id}/proof/verify`).then(setProof).catch((failure) => setNotice(explain(failure)))}><FileCheck2 size={16} aria-hidden="true" /> Verify proof of delivery</button>
          {proof && <div className="sc-checks" style={{ marginTop: ".6rem" }}>
            {proof.onChainHash && <p className="sc-check" data-ok="true" style={{ ["--i" as string]: 0, display: "block" }}><span className="sc-muted">Recorded on chain</span><br /><HashText value={proof.onChainHash} /></p>}
            {proof.recomputedHash && <p className="sc-check" data-ok={proof.intact} style={{ ["--i" as string]: 1, display: "block" }}><span className="sc-muted">Recomputed from stored file</span><br /><HashText value={proof.recomputedHash} /></p>}
            <p className="sc-check" data-ok={!!proof.intact} style={{ ["--i" as string]: 2 }}><span className="sc-pill" data-tone={proof.intact ? "ok" : proof.tampered ? "bad" : "warn"}>{proof.intact ? "Evidence intact" : proof.tampered ? "Evidence modified" : "Not verifiable"}</span> {proof.message}</p></div>}</div>}
      </section> : <section className="sc-panel"><p className="sc-empty">Select a shipment to see its timeline.</p></section>}
    </div>

    {s && <section className="sc-panel"><h2><Activity size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Custody and checkpoint history</h2>
      {!history.length ? <p className="sc-empty">No events recorded yet.</p> : <ul className="sc-feed">{history.map((e, i) => <li key={e.id} style={delay(i)}>
        <strong>{label(e.kind)}{e.detail ? " - " + label(e.detail) : ""}</strong>
        <span className="sc-mono">by {short(e.actor, 8, 6)}{e.counterparty ? " to " + short(e.counterparty, 8, 6) : ""} | {new Date(e.createdAt).toLocaleString()}</span>
        <HashText value={e.transactionHash} compact /></li>)}</ul>}</section>}

    {s && <DelayRisk shipment={s} />}
    {pending && <ConfirmAction title={pending.title} confirmLabel="Sign and send" cancel={() => setPending(undefined)} confirm={() => { const run = pending.run; setPending(undefined); void run(); }}>{pending.text}</ConfirmAction>}
    <Notice message={notice} clear={() => setNotice("")} />
  </>;
}

export function Shipments() {
  return <ScPage><WalletGate reason="Shipment actions are signed by your AgroTrust wallet. Create or unlock it. No browser extension is needed."><Console /></WalletGate></ScPage>;
}
