import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Boxes, Factory, Gauge, PackageCheck } from "lucide-react";
import { id } from "ethers";
import { ConfirmAction } from "./ConfirmAction";
import { useOwnWallet } from "./agroWallet";
import { WarehouseLive } from "./LiveBoards";
import { LiveBoundary } from "./LiveKit";
import { ScPage, SyncRing, CopyButton, HashText, Hero, Kpis, Notice, RiskGauge, StatusPill, WalletGate, delay } from "./SupplyUI";
import { api, contracts, explain, label, same, send, toRef, type Ledger, type Lot, type Prediction, type ReceiptStatus } from "./supply";

const RECEIPT: ReceiptStatus[] = ["NONE", "ACTIVE", "RESERVED", "REDEEMED"];
type Chain = { status: ReceiptStatus; holder: string; orderRef: string; certificateId: string };
type Pending = { title: string; text: string; run: () => Promise<void> };
const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function ReceiptSteps({ status }: { status: ReceiptStatus }) {
  const index = RECEIPT.indexOf(status) - 1;
  return <ol className="sc-steps" style={{ gridTemplateColumns: "repeat(3, 1fr)" }} aria-label={"Receipt lifecycle: " + label(status)}>
    {["Active", "Reserved", "Redeemed"].map((step, i) => <li className="sc-step" key={step} style={delay(i)} data-state={i < index || status === "REDEEMED" ? "done" : i === index ? "current" : "todo"}>
      <span className="sc-node" aria-hidden="true">{i + 1}</span>{step}</li>)}
  </ol>;
}

function localDateTimeValue(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function WarehouseDelayEstimate({ lot }: { lot: Lot }) {
  const [prediction, setPrediction] = useState<Prediction>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lotWeightT = lot.quantityKg / 1000;
  const weightT = Number(Math.max(0.1, Math.min(60, lotWeightT)).toFixed(1));

  async function estimate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const dispatch = new Date(field(form, "dispatch"));
    setError("");
    setPrediction(undefined);
    if (!Number.isFinite(dispatch.getTime())) {
      setError("Choose a valid planned dispatch time.");
      return;
    }

    setBusy(true);
    try {
      const result = await api<Prediction>("/predict/delivery", { method: "POST", body: {
        distance_km: Number(field(form, "distance")),
        weight_t: Number(field(form, "weight")),
        dispatch_hour: dispatch.getHours(),
        day_of_week: (dispatch.getDay() + 6) % 7,
        month: dispatch.getMonth() + 1,
        carrier_delay_rate: Number(field(form, "delayRate")),
        carrier_trips: Number(field(form, "trips")),
        road_quality: Number(field(form, "road")),
        weather_severity: Number(field(form, "weather")),
      } });
      setPrediction(result);
    } catch (failure) {
      setError(explain(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section className="sc-panel" aria-label="Warehouse what-if delay estimate">
    <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
      <h2><Gauge size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />What-if delay estimate</h2>
      <span className="sc-pill" data-tone="info">Run on demand</span>
    </header>
    <p className="sc-muted">Compare a planned delivery scenario for this lot. The estimate is advisory and does not change stock, receipts or shipment status.</p>
    <form className="sc-form" onSubmit={estimate} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))" }}>
      <label>Distance (km)<input name="distance" type="number" min="1" max="3000" step="1" defaultValue="420" required /></label>
      <label>Weight (tonnes)<input name="weight" type="number" min="0.1" max="60" step="0.1" defaultValue={weightT} required />
        <small className="sc-muted">{lotWeightT === weightT ? "Prefilled from this lot; editable for a scenario." : `Lot is ${lotWeightT.toFixed(2)} t; model range is 0.1-60 t, so the default is capped.`}</small></label>
      <label>Planned dispatch<input name="dispatch" type="datetime-local" defaultValue={localDateTimeValue(new Date())} required /></label>
      <label>Carrier delay rate<input name="delayRate" type="number" min="0" max="1" step="0.01" defaultValue="0.25" required /></label>
      <label>Carrier trips<input name="trips" type="number" min="0" max="100000" step="1" defaultValue="120" required /></label>
      <label>Road quality<select name="road" defaultValue="1"><option value="0">Good</option><option value="1">Fair</option><option value="2">Poor</option></select></label>
      <label>Weather severity<select name="weather" defaultValue="0"><option value="0">Clear</option><option value="1">Moderate</option><option value="2">Severe</option></select></label>
      <button className="primary sc-btn" disabled={busy}>{busy ? "Estimating..." : "Estimate delay"}</button>
    </form>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}
    {busy && <p className="sc-empty" role="status">Calculating this scenario...</p>}
    {prediction && <div className="sc-split" style={{ marginTop: ".8rem" }} aria-live="polite">
      <div className="sc-form"><RiskGauge probability={prediction.delay_probability} level={prediction.risk_level} />
        <p style={{ textAlign: "center" }}><strong>{prediction.risk_level}</strong> delay risk</p></div>
      <div className="sc-form">
        <p>Planned <span className="sc-mono">{prediction.planned_hours} h</span>, estimated <strong className="sc-mono">{prediction.estimated_hours} h</strong>
          <br /><span className="sc-muted">Tree spread: {prediction.estimated_hours_p10}-{prediction.estimated_hours_p90} h</span></p>
        <p className="sc-muted sc-mono">{prediction.model_version} | {new Date(prediction.timestamp).toLocaleString()}</p>
        <p className="sc-note" data-tone="warn">{prediction.limitations}</p>
      </div>
    </div>}
  </section>;
}

function Console() {
  const wallet = useOwnWallet();
  const [lots, setLots] = useState<Lot[]>([]);
  const [chain, setChain] = useState<Record<string, Chain>>({});
  const [manager, setManager] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState("");
  const [ledger, setLedger] = useState<Ledger>();
  const [pending, setPending] = useState<Pending>();
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<"lot" | "available" | "total">("lot");

  const refresh = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const [rows, { receipts }] = await Promise.all([api<Lot[]>("/inventory"), contracts()]);
      const entries = await Promise.all(rows.filter((lot) => lot.receiptId).map(async (lot) => {
        const r = await receipts.receipts(lot.receiptId);
        return [lot.id, { status: RECEIPT[Number(r.status)], orderRef: r.orderRef as string, certificateId: String(r.certificateId), holder: String(await receipts.ownerOf(lot.receiptId)) }] as const;
      }));
      setLots(rows);
      setChain(Object.fromEntries(entries));
      setManager(await receipts.managers(wallet.address));
      setError("");
      setLastUpdated(new Date());
    } catch (failure) { setError(explain(failure)); }
    finally { setLoading(false); }
  }, [wallet.address]);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 8000); return () => window.clearInterval(timer); }, [refresh]);
  const lot = lots.find((item) => item.id === selected);
  useEffect(() => { setLedger(undefined); }, [selected]);
  useEffect(() => {
    if (selected) void api<Ledger>(`/inventory/${selected}/ledger`).then(setLedger).catch((failure) => setError(explain(failure)));
  }, [selected, lots]);

  const queryFilter = query.trim().toLowerCase();
  const visibleLots = (queryFilter ? lots.filter((item) => [item.commodity, item.location, item.lotRef].some((value) => value.toLowerCase().includes(queryFilter))) : lots)
    .slice()
    .sort((a, b) => sortKey === "available" ? a.availableKg - b.availableKg : sortKey === "total" ? b.quantityKg - a.quantityKg : a.lotRef.localeCompare(b.lotRef));

  const ask = (title: string, text: string, run: () => Promise<void>) => setPending({ title, text, run });
  async function act(run: () => Promise<void>) {
    setBusy(true); setNotice("");
    try { await run(); await refresh(); }
    catch (failure) { setNotice(explain(failure)); }
    finally { setBusy(false); }
  }
  const signed = (run: (signer: Parameters<Parameters<typeof send>[0]>[0]) => Promise<{ hash: string; wait: () => Promise<unknown> }>) => send(run, setNotice);

  function deposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), reset = event.currentTarget;
    ask("Register stock", `Record ${field(form, "kg")} kg of ${field(form, "commodity")} at ${field(form, "location")}. This is a database record, not a blockchain transaction.`, () => act(async () => {
      const created = await api<Lot>("/inventory/deposits", { method: "POST", body: { lotRef: toRef(field(form, "lot")), commodity: field(form, "commodity"), location: field(form, "location"), depositor: field(form, "depositor"), quantityKg: Number(field(form, "kg")) } });
      setSelected(created.id); reset.reset(); setNotice("Stock registered.");
    }));
  }

  const status = lot ? chain[lot.id]?.status : undefined;
  const mine = lot && chain[lot.id] ? same(chain[lot.id].holder, wallet.address) : false;
  const totals = lots.reduce((sum, item) => ({ total: sum.total + item.quantityKg, free: sum.free + item.availableKg }), { total: 0, free: 0 });
  const count = (state: ReceiptStatus) => Object.values(chain).filter((item) => item.status === state).length;

  return <>
    <Hero kicker={loading ? "Syncing inventory" : "Live inventory ledger"} title="Warehouse console" tone={error ? "bad" : "ok"}>
      <div className="sc-form" style={{ justifyItems: "end", gap: ".35rem" }}>
        <span className="sc-pill" data-tone={manager ? "ok" : "idle"}>{manager ? "Warehouse manager" : "Depositor view"}</span>
        {lastUpdated && <small className="sc-muted sc-mono"><SyncRing stamp={lastUpdated} seconds={8} /> Updated {lastUpdated.toLocaleTimeString()}</small>}
      </div></Hero>
    <Kpis items={[{ label: "Stock registered", value: totals.total, suffix: " kg" }, { label: "Available now", value: totals.free, suffix: " kg" },
      { label: "Active receipts", value: count("ACTIVE") }, { label: "Reserved", value: count("RESERVED") }, { label: "Redeemed", value: count("REDEEMED") }]} ready={!loading && !error} />
    <LiveBoundary name="The live warehouse monitor"><WarehouseLive lots={lots} receipts={chain} ready={!loading && !error} /></LiveBoundary>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}

    <div className="sc-split">
      <div className="sc-panel">
        <h2><Factory size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Register stock</h2>
        {manager ? <form className="sc-form" onSubmit={deposit}>
          <label>Lot reference (text or 0x bytes32)<input name="lot" required maxLength={150} placeholder="agrotrust-demo-v1/wheat-..." /></label>
          <label>Commodity<input name="commodity" required maxLength={80} defaultValue="Wheat" /></label>
          <label>Warehouse location<input name="location" required maxLength={120} /></label>
          <label>Depositor wallet<input name="depositor" required pattern="0x[0-9a-fA-F]{40}" placeholder="0x..." /></label>
          <label>Quantity (whole kg)<input name="kg" type="number" min="1" step="1" required /></label>
          <button className="primary sc-btn" disabled={busy}>Register deposit</button></form> :
          <p className="sc-empty">Only authorized warehouse managers register deposits. You can see the stock deposited under your wallet.</p>}
      </div>

      <div className="sc-panel">
        <h2><Boxes size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Inventory</h2>
        {loading ? <div className="skeleton" role="status" aria-label="Loading inventory" /> : !lots.length ? <p className="sc-empty">No stock yet. Registered lots and their warehouse receipts appear here.</p> :
          <>
            <div className="sc-tools">
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search commodity, lot or location" aria-label="Search inventory" />
              <select value={sortKey} onChange={(event) => setSortKey(event.target.value as "lot" | "available" | "total")} aria-label="Sort inventory">
                <option value="lot">Sort: lot</option>
                <option value="available">Sort: available</option>
                <option value="total">Sort: total</option>
              </select>
            </div>
            {!visibleLots.length ? <p className="sc-empty">No stock matches your search.</p> :
              <div className="sc-table-wrap"><table className="sc-table"><thead><tr><th>Lot</th><th>Stock</th><th>Receipt</th><th><span className="sr-only">Open</span></th></tr></thead><tbody>
            {visibleLots.map((item, i) => <tr key={item.id} style={delay(i)} aria-selected={item.id === selected}>
              <td><strong>{item.commodity}</strong><br /><span className="sc-muted">{item.location}</span><br /><HashText value={item.lotRef} compact /></td>
              <td><div className="sc-bar" role="img" aria-label={`${item.availableKg} of ${item.quantityKg} kg available`}><i style={{ ["--v" as string]: (item.availableKg / item.quantityKg) * 100 + "%" }} /></div><span className="sc-mono">{item.availableKg.toLocaleString()} / {item.quantityKg.toLocaleString()} kg</span></td>
              <td>{chain[item.id] ? <StatusPill status={chain[item.id].status} /> : <span className="sc-muted">None</span>}</td>
              <td><button className="sc-link" onClick={() => setSelected(item.id)}>Open</button></td></tr>)}
          </tbody></table></div>}
          </>}
      </div>
    </div>

    {lot && <section className="sc-panel" aria-label="Selected lot">
      <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}><h2><PackageCheck size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />{lot.commodity} <span className="sc-muted">| {lot.location}</span></h2>
        {ledger && <span className="sc-pill" data-tone={ledger.reconciled ? "ok" : "bad"}>{ledger.reconciled ? "Ledger reconciled" : "Ledger mismatch"}</span>}</header>
      <p className="sc-mono" style={{ overflowWrap: "anywhere" }}>{lot.lotRef} <CopyButton text={lot.lotRef} name="lot reference" /></p>
      <ReceiptSteps status={status ?? "NONE"} />
      {!status && <p className="sc-note">No warehouse receipt yet. A receipt is a platform claim on this whole lot, backed by a valid quality certificate. It is not legal title.</p>}

      <div className="sc-split">
        <div className="sc-form">
          <h3>Actions</h3>
          {manager && !lot.receiptId && <form className="sc-form" onSubmit={(event) => { event.preventDefault(); const cert = field(new FormData(event.currentTarget), "cert");
            ask("Issue warehouse receipt", `Mint a receipt for ${lot.quantityKg} kg to ${lot.depositor}, backed by certificate #${cert}. Your wallet signs and pays gas with test ETH.`, () => act(async () => {
              const hash = await signed(async (signer) => (await contracts(signer)).receipts.mint(lot.depositor, lot.lotRef, BigInt(cert), lot.quantityKg, id(lot.location)));
              await api(`/inventory/${lot.id}/receipt`, { method: "POST", body: { transactionHash: hash } });
              setNotice("Receipt issued and linked to this lot.");
            })); }}>
            <label>Quality certificate ID (from the certificate page)<input name="cert" type="number" min="1" required /></label>
            <button className="primary sc-btn" disabled={busy}>Issue receipt on chain</button></form>}
          {status === "ACTIVE" && mine && <form className="sc-form" onSubmit={(event) => { event.preventDefault(); const order = field(new FormData(event.currentTarget), "order");
            ask("Reserve receipt", "Reserving locks the receipt so it cannot be transferred or reserved twice. Order reference: " + order, () => act(async () => {
              await signed(async (signer) => (await contracts(signer)).receipts.reserve(lot.receiptId, toRef(order)));
              setNotice("Receipt reserved for the order.");
            })); }}>
            <label>Order reference (text or 0x bytes32)<input name="order" required /></label><button className="secondary sc-btn" disabled={busy}>Reserve for order</button></form>}
          {status === "RESERVED" && mine && <button className="secondary sc-btn" disabled={busy} onClick={() => ask("Release reservation", "The receipt returns to Active and can be traded again.", () => act(async () => {
            await signed(async (signer) => (await contracts(signer)).receipts.release(lot.receiptId)); setNotice("Reservation released."); }))}>Release reservation</button>}
          {manager && (status === "ACTIVE" || status === "RESERVED") && <button className="secondary sc-btn" disabled={busy} onClick={() => ask("Redeem receipt", "Redeeming is final: the goods leave storage and this receipt can never be used again.", () => act(async () => {
            await signed(async (signer) => (await contracts(signer)).receipts.redeem(lot.receiptId)); setNotice("Receipt redeemed."); }))}>Redeem (goods leaving storage)</button>}
          {manager && lot.availableKg > 0 && <form className="sc-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget), reset = event.currentTarget;
            ask("Release stock", `Withdraw ${field(form, "kg")} kg from this lot.`, () => act(async () => {
              await api(`/inventory/${lot.id}/withdrawals`, { method: "POST", body: { quantityKg: Number(field(form, "kg")), note: field(form, "note"), idempotencyKey: crypto.randomUUID() } }); reset.reset(); setNotice("Withdrawal recorded."); })); }}>
            <label>Withdraw (kg)<input name="kg" type="number" min="1" max={lot.availableKg} required /></label>
            <label>Note<input name="note" maxLength={200} /></label><button className="secondary sc-btn" disabled={busy}>Record withdrawal</button>
            {lot.receiptId && status !== "REDEEMED" && <p className="sc-note" data-tone="warn">Receipted stock can only be released after its receipt is redeemed.</p>}</form>}
          {!manager && !(status === "ACTIVE" && mine) && !(status === "RESERVED" && mine) && <p className="sc-muted">No actions are available to your wallet for this lot.</p>}
        </div>
        <div>
          <h3>Deposit and withdrawal ledger</h3>
          {!ledger ? <div className="skeleton" /> : <div className="sc-table-wrap"><table className="sc-table"><thead><tr><th>Movement</th><th>kg</th><th>When</th></tr></thead><tbody>
            {ledger.movements.map((m, i) => <tr key={m.id} style={delay(i)}><td><span className="sc-pill" data-tone={m.kind === "DEPOSIT" ? "ok" : "warn"}>{m.kind === "DEPOSIT" ? "Deposit" : "Withdrawal"}</span> {m.note ? <span className="sc-muted">{m.note}</span> : null}</td>
              <td className="sc-mono">{m.kind === "DEPOSIT" ? "+" : "-"}{m.quantityKg.toLocaleString()}</td><td className="sc-muted">{new Date(m.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
          {ledger && <p className="sc-muted">Balance from movements: <span className="sc-mono">{ledger.balanceKg.toLocaleString()} kg</span> | recorded available: <span className="sc-mono">{ledger.lot.availableKg.toLocaleString()} kg</span></p>}
        </div>
      </div>
      <WarehouseDelayEstimate key={lot.id} lot={lot} />
    </section>}

    {pending && <ConfirmAction title={pending.title} confirmLabel="Confirm" cancel={() => setPending(undefined)} confirm={() => { const run = pending.run; setPending(undefined); void run(); }}>{pending.text}</ConfirmAction>}
    <Notice message={notice} clear={() => setNotice("")} />
  </>;
}

export function Warehouse() {
  return <ScPage><WalletGate reason="Inventory is tied to your wallet identity. Create or unlock your AgroTrust wallet. No browser extension is needed."><Console /></WalletGate></ScPage>;
}
