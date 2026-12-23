import { useMemo, useState } from "react";
import { Contract } from "ethers";
import { Activity, Banknote, CircleAlert, Clock, Gavel, History, Inbox, Lock, Search, Wallet } from "lucide-react";
import { NavLink } from "react-router-dom";
import { signer, submitTransaction } from "./chain";
import { useApi } from "./api";
import { ConfirmAction } from "./ConfirmAction";
import { disputeReader, escrowContracts, escrowReader, formatTime, loadActivity, loadAllOrders, loadMyOrders, loadOrderEvents, sameAddress, type EscrowContracts, type EscrowOrder, type OrderEvent } from "./escrow";
import { FILTERS, lifecycle, matchesFilter, nextAction, STATUS_TONE, summarize, shortAddress, fmtEth } from "./payments-view.mjs";
import { useChainClock, useRefreshOnBlock } from "./live";
import { AnimatedCount, AnimatedEth, Badge, Donut, Empty, Kpi, Live, NextAction, Party, Skeleton, Stepper, Tabs, Timeline, toneClass } from "./m3-ui";

type Send = (escrow: Contract) => Promise<{ hash: string; wait: () => Promise<{ hash: string } | null> }>;
const idPattern = /^[1-9]\d{0,17}$/;
const STATUS_COLORS: Record<string, string> = { Created: "#5b8fa8", Funded: "#3f8f6b", Delivered: "#b68a49", Disputed: "#d0833b", Released: "#2f7d4f", Refunded: "#8aa05a", Resolved: "#6b7fb5", Cancelled: "#8b948c" };
const EVENT_TONE: Record<string, string> = { EscrowCreated: "info", EscrowFunded: "info", DeliveryReported: "info", FundsReleased: "success", FundsRefunded: "success", EscrowCancelled: "muted", DisputeFrozen: "warning", DisputeSettled: "success", DisputeOpened: "warning", EvidenceSubmitted: "warning", DisputeResolved: "success" };
const SORTS = [{ key: "newest", label: "Newest first" }, { key: "oldest", label: "Oldest first" }, { key: "deadline", label: "Deadline soonest" }, { key: "value", label: "Highest value" }] as const;

export function Payments({ account }: { account: string }) {
  const api = useApi();
  const clock = useChainClock();
  const [contracts, setContracts] = useState<EscrowContracts>();
  const [orders, setOrders] = useState<EscrowOrder[]>();
  const [pending, setPending] = useState(0n);
  const [reporter, setReporter] = useState(false);
  const [privileged, setPrivileged] = useState(false);
  const [activity, setActivity] = useState<OrderEvent[]>([]);
  const [history, setHistory] = useState<Record<string, OrderEvent[]>>({});
  const [expanded, setExpanded] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ text: string; send: Send }>();
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("newest");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [kind, setKind] = useState<"ForwardAuction" | "ReverseAuction">("ForwardAuction");
  const [auctionId, setAuctionId] = useState("");

  async function load() {
    if (!account) return;
    try {
      const c = contracts ?? await escrowContracts();
      setContracts(c);
      const escrow = escrowReader(c);
      const [owed, canReport, arbitrator] = await Promise.all([escrow.pending(account), escrow.deliveryReporters(account), disputeReader(c).arbitrators(account)]);
      const special = Boolean(canReport) || Boolean(arbitrator);
      const rows = special && scope === "all" ? await loadAllOrders(c) : await loadMyOrders(c, account);
      setPending(owed as bigint); setReporter(Boolean(canReport)); setPrivileged(special); setOrders(rows);
      setActivity(await loadActivity(c, rows.map((row) => row.id)));
      const open = expanded.filter((id) => rows.some((row) => row.id.toString() === id));
      const fresh = await Promise.all(open.map(async (id) => [id, await loadOrderEvents(c, BigInt(id))] as const));
      setHistory(Object.fromEntries(fresh));
      setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); setOrders((current) => current ?? []); }
  }
  useRefreshOnBlock(clock.block + ":" + account + ":" + scope + ":" + expanded.join(","), load, !!account);

  async function run(send: Send) {
    if (!contracts) return;
    setBusy(true);
    let confirmedHash = "";
    try {
      const connected = await signer();
      const escrow = new Contract(contracts.Escrow.address, contracts.Escrow.abi, connected);
      await submitTransaction(async () => {
        const tx = await send(escrow);
        return { hash: tx.hash, wait: async () => { const receipt = await tx.wait(); confirmedHash = receipt?.hash ?? ""; return receipt; } };
      }, setNotice);
      await load();
      if (confirmedHash && api.session) await api.request("/payments/events", "POST", { transactionHash: confirmedHash }).catch(() => undefined);
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }
  const ask = (text: string, send: Send) => setConfirm({ text, send });
  const toggle = (id: string) => setExpanded((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);

  const roleOf = (o: EscrowOrder) => sameAddress(account, o.buyer) ? "buyer" : sameAddress(account, o.seller) ? "seller" : "observer";
  const rows = useMemo(() => (orders ?? []).map((order) => ({ order, role: roleOf(order), next: nextAction(order, roleOf(order), clock.now, reporter) })), [orders, clock.now, reporter, account]); // eslint-disable-line react-hooks/exhaustive-deps
  const summary = useMemo(() => summarize(orders ?? []), [orders]);
  const actionCount = rows.filter((row) => row.next.needsAction).length;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows.filter((row) => matchesFilter(filter, row.order, row.next.needsAction)
      && (!q || row.order.id.toString() === q.replace("#", "") || row.order.status.toLowerCase().includes(q) || row.order.buyer.toLowerCase().includes(q) || row.order.seller.toLowerCase().includes(q)));
    const key = (row: (typeof rows)[number]) => row.next.deadline > 0 && row.next.remaining >= 0 ? row.next.deadline : Number.MAX_SAFE_INTEGER;
    return [...list].sort((a, b) => sort === "oldest" ? Number(a.order.id - b.order.id) : sort === "value" ? (a.order.price < b.order.price ? 1 : -1) : sort === "deadline" ? key(a) - key(b) : Number(b.order.id - a.order.id));
  }, [rows, filter, query, sort]);

  if (!account) return <div className="m3-card"><Empty icon={<Wallet size={28} />} title="Connect your wallet" text="Your escrow orders, balances and activity appear here as soon as you connect." /></div>;

  return <div className="m3">
    {confirm && <ConfirmAction cancel={() => setConfirm(undefined)} confirm={() => { const next = confirm; setConfirm(undefined); void run(next.send); }}>{confirm.text}</ConfirmAction>}
    <div className="m3-head">
      <p className="m3-sub" style={{ margin: 0, maxWidth: "46rem" }}>Escrow holds local test ETH, which has no monetary value. Funds move only when the contract rules allow it, and this page updates itself as the chain advances.</p>
      <Live block={clock.block} ready={clock.ready} now={clock.now} />
    </div>
    {error && <div className="m3-alert" role="alert"><div className="m3-head"><span>{error}</span><button className="secondary" onClick={() => void load()}>Retry</button></div></div>}
    {notice && <div className="m3-alert m3-ok" role="status"><div className="m3-head"><span className="m3-mono">{notice}</span><button className="secondary" onClick={() => setNotice("")}>Dismiss</button></div></div>}

    {orders === undefined && !error ? <Skeleton rows={3} /> : <>
      <div className="m3-kpis">
        <Kpi icon={<Lock size={14} />} label="Held in escrow" unit="ETH" tone="info" delay={0} hint={summary.counts.Funded + summary.counts.Delivered + summary.counts.Disputed + " active orders"}><AnimatedEth wei={summary.heldWei} /></Kpi>
        <Kpi icon={<Wallet size={14} />} label="Ready to withdraw" unit="ETH" tone={pending > 0n ? "success" : "muted"} attention={pending > 0n} delay={60}
          hint={pending > 0n ? <button className="primary" disabled={busy} onClick={() => ask("Withdraw " + fmtEth(pending) + " ETH to your wallet.", (escrow) => escrow.withdraw())}>Withdraw now</button> : "Nothing credited yet"}><AnimatedEth wei={pending} /></Kpi>
        <Kpi icon={<Clock size={14} />} label="Open orders" tone="info" delay={120} hint={summary.counts.Created + " awaiting funding"}><AnimatedCount value={summary.openCount} /></Kpi>
        <Kpi icon={<CircleAlert size={14} />} label="Action needed" tone={actionCount ? "warning" : "muted"} attention={actionCount > 0} delay={180} hint={actionCount ? "Waiting for you" : "You are all caught up"}><AnimatedCount value={actionCount} /></Kpi>
        <Kpi icon={<Gavel size={14} />} label="In dispute" tone={summary.disputeCount ? "warning" : "muted"} delay={240} hint={summary.disputeCount ? <NavLink to="/disputes">Open disputes</NavLink> : "No frozen orders"}><AnimatedCount value={summary.disputeCount} /></Kpi>
        <Kpi icon={<Banknote size={14} />} label="Completed volume" unit="ETH" tone="success" delay={300} hint={summary.doneCount + " finished orders"}><AnimatedEth wei={summary.completedWei} /></Kpi>
      </div>

      <div className="m3-grid-2">
        <section className="m3-card" aria-labelledby="status-chart"><h2 id="status-chart">Orders by status</h2><p className="m3-sub">Updates live. Hover a slice for its count.</p>
          <div style={{ marginTop: ".75rem" }}><Donut centerLabel="orders" centerValue={summary.total} data={Object.keys(STATUS_COLORS).map((status) => ({ label: status, value: summary.counts[status] ?? 0, color: STATUS_COLORS[status] }))} /></div></section>
        <section className="m3-card" aria-labelledby="activity"><div className="m3-head"><h2 id="activity"><Activity size={15} style={{ display: "inline", marginRight: ".35rem" }} />Live activity</h2><span className="m3-chip">{activity.length} latest</span></div>
          <div style={{ marginTop: ".75rem", maxHeight: "17rem", overflow: "auto" }}>
            {activity.length === 0 ? <Empty icon={<Inbox size={26} />} title="No activity yet" text="Every escrow event on your orders shows up here the moment it is mined." /> :
              <Timeline items={activity.map((event) => ({ key: event.txHash + event.logIndex, tone: EVENT_TONE[event.name], title: event.label + " - order #" + event.orderId, detail: event.detail, meta: formatTime(event.time) + " - block " + event.blockNumber }))} />}
          </div></section>
      </div>

      <section className="m3-card" aria-labelledby="create-escrow"><h2 id="create-escrow">Create escrow from a finished auction</h2>
        <p className="m3-sub">Once an auction is finalized with a winner, anyone can create its escrow, once. The auction decides the buyer, seller and price.</p>
        <form className="m3-row" style={{ marginTop: ".75rem", alignItems: "flex-end" }} onSubmit={(event) => {
          event.preventDefault();
          if (!contracts || !idPattern.test(auctionId)) return setNotice("Enter a valid auction ID.");
          const source = contracts[kind].address;
          ask("Create the escrow for " + (kind === "ForwardAuction" ? "forward" : "reverse") + " auction #" + auctionId + ".", (escrow) => escrow.createFromAuction(source, BigInt(auctionId)));
        }}>
          <label className="m3-field">Type<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}><option value="ForwardAuction">Forward auction</option><option value="ReverseAuction">Reverse auction</option></select></label>
          <label className="m3-field">Auction ID<input inputMode="numeric" value={auctionId} onChange={(event) => setAuctionId(event.target.value.trim())} style={{ width: "7rem" }} /></label>
          <button className="primary" disabled={busy}>Create escrow</button>
        </form></section>

      <section className="m3-orders" aria-labelledby="orders">
        <div className="m3-toolbar">
          <h2 id="orders" style={{ margin: 0 }}>{privileged && scope === "all" ? "All escrow orders" : "My escrow orders"}</h2>
          <div className="m3-row">
            {privileged && <Tabs label="Order scope" value={scope} onChange={setScope} items={[{ key: "mine", label: "Mine" }, { key: "all", label: "All orders" }]} />}
            <label className="m3-field"><Search size={14} aria-hidden="true" /><input type="search" aria-label="Search orders" placeholder="Order #, address or status" value={query} onChange={(event) => setQuery(event.target.value)} style={{ width: "13rem" }} /></label>
            <label className="m3-field">Sort<select aria-label="Sort orders" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>{SORTS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
          </div>
        </div>
        <Tabs label="Filter orders" value={filter} onChange={setFilter} items={FILTERS.map((item) => ({ key: item.key, label: item.label, hot: item.key === "action",
          count: item.key === "action" ? actionCount : rows.filter((row) => matchesFilter(item.key, row.order, row.next.needsAction)).length }))} />

        {visible.length === 0 && <div className="m3-card"><Empty icon={<Inbox size={28} />} title={rows.length ? "No orders match this view" : "No escrow orders yet"} text={rows.length ? "Try another filter or clear the search." : "Finish an auction, then create its escrow above."} /></div>}
        {visible.map(({ order: o, role, next }, index) => {
          const isBuyer = role === "buyer", isSeller = role === "seller", isParty = isBuyer || isSeller;
          const delivered = o.acceptanceDeadline > 0;
          const life = lifecycle(o.status, delivered);
          const id = o.id.toString();
          const barStart = o.status === "Delivered" ? o.acceptanceDeadline - o.acceptanceWindow : o.createdAt;
          const canCancel = o.status === "Created" && (isParty || clock.now > o.fundingDeadline);
          const canDispute = isParty && (o.status === "Funded" || (o.status === "Delivered" && clock.now <= o.acceptanceDeadline));
          const open = expanded.includes(id);
          return <article key={id} className={"m3-card m3-order " + (next.needsAction ? "needs" : "")} style={{ animationDelay: Math.min(index, 8) * 40 + "ms" }} aria-label={"Escrow order " + id}>
            <div className="m3-head">
              <div className="m3-row"><h3>Order #{id}</h3><Badge tone={STATUS_TONE[o.status]}>{o.status}</Badge><span className="m3-chip">{isBuyer ? "You are the buyer" : isSeller ? "You are the seller" : reporter ? "Reporter view" : "Observer"}</span></div>
              <div className="m3-price">{fmtEth(o.price)} <span className="m3-kpi-unit">ETH</span></div>
            </div>
            <Stepper steps={life.steps} />
            <NextAction {...next} start={barStart} end={next.deadline || undefined} now={clock.now} />
            <dl className="m3-facts">
              <Party label="Buyer" address={o.buyer} you={isBuyer} />
              <Party label="Seller" address={o.seller} you={isSeller} />
              <div><dt>Source</dt><dd>{o.source ? "Auction #" + o.sourceId + " (" + shortAddress(o.source) + ")" : "Fixed-price order"}</dd></div>
              <div><dt>Lot reference</dt><dd className="m3-mono" title={o.lotRef}>{o.lotRef.slice(0, 10)}...</dd></div>
              <div><dt>Fund by</dt><dd>{formatTime(o.fundingDeadline)}</dd></div>
              <div><dt>Delivery due</dt><dd>{formatTime(o.deliveryDeadline)}</dd></div>
            </dl>
            <div className="m3-actions">
              {isBuyer && o.status === "Created" && clock.now <= o.fundingDeadline && <button className="primary" disabled={busy} onClick={() => ask("Fund order #" + id + " with exactly " + fmtEth(o.price) + " ETH.", (escrow) => escrow.fund(o.id, { value: o.price }))}>Fund escrow</button>}
              {reporter && o.status === "Funded" && <button className="primary" disabled={busy} onClick={() => ask("Record delivery for order #" + id + ". This starts the buyer's acceptance window.", (escrow) => escrow.reportDelivery(o.id))}>Report delivery</button>}
              {isBuyer && o.status === "Delivered" && <button className="primary" disabled={busy} onClick={() => ask("Accept delivery and credit " + fmtEth(o.price) + " ETH to the seller.", (escrow) => escrow.acceptDelivery(o.id))}>Accept delivery</button>}
              {o.status === "Delivered" && clock.now > o.acceptanceDeadline && <button className="primary" disabled={busy} onClick={() => ask("The buyer did not respond in time. Credit the seller.", (escrow) => escrow.releaseAfterAcceptanceTimeout(o.id))}>Release to seller</button>}
              {isBuyer && o.status === "Funded" && clock.now > o.deliveryDeadline && <button className="primary" disabled={busy} onClick={() => ask("No delivery was recorded in time. Credit a refund to the buyer.", (escrow) => escrow.claimTimeoutRefund(o.id))}>Claim refund</button>}
              {canCancel && <button className="secondary" disabled={busy} onClick={() => ask("Cancel unfunded order #" + id + ".", (escrow) => escrow.cancelUnfunded(o.id))}>Cancel order</button>}
              {canDispute && <NavLink className="secondary" to={"/disputes?order=" + id}>Open dispute</NavLink>}
              {(o.status === "Disputed" || o.status === "Resolved") && <NavLink className="secondary" to={"/disputes?order=" + id}>View dispute</NavLink>}
              {!["Created", "Cancelled"].includes(o.status) && <NavLink className="secondary" to={"/invoices/" + id}>Invoice</NavLink>}
              <button className="secondary" aria-expanded={open} onClick={() => toggle(id)}><History size={14} style={{ display: "inline", marginRight: ".3rem" }} />{open ? "Hide history" : "History"}</button>
            </div>
            {open && <div className={toneClass("info")}><h4 style={{ marginBottom: ".6rem" }}>On-chain history</h4>
              {history[id] === undefined ? <Skeleton rows={1} /> : <Timeline items={history[id].map((event) => ({ key: event.txHash + event.logIndex, tone: EVENT_TONE[event.name], title: event.label, detail: event.detail, meta: formatTime(event.time) + " - block " + event.blockNumber + " - tx " + event.txHash.slice(0, 10) + "..." }))} />}</div>}
          </article>;
        })}
      </section>
    </>}
  </div>;
}
