import { BidTrend, TransactionReference } from "./TradingComponents";
import { Activity, ArrowUpRight, Clock3, Gavel, Grid2X2, List, TrendingUp } from "lucide-react";
import { Link } from "react-router-dom";
import { ConfirmAction } from "./ConfirmAction";
import { countdown } from "./countdown.mjs";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Contract, formatEther, id as hash, ZeroAddress } from "ethers";
import { deployments, readContract, rpc, signer, submitTransaction, type Deployment, type Listing, type Mode } from "./chain";
import { deadlineFromLatest, localChainTime, parseTotalEth, showTotalEth } from "./local-auction.mjs";
import { MixBars, SafeImage, StatusDonut, cropImage, cropKey, type MixBar } from "./MarketVisuals";

type Row = { id: bigint; listing: Listing; mode: Mode; deployment: Deployment };
type Demo = { reference: string; commodity: string; quantity: string; grade: string; owner: string; participant: string };
type Bid = { wallet: string; price: bigint; lot: string; key: string; hash: string };
const modes = ["ForwardAuction", "ReverseAuction"] as const;
const statuses = ["Missing", "Open", "Cancelled", "Finalized"];
const stateOrder = ["Open", "Awaiting finalization", "Finalized", "Cancelled", "Missing"] as const;
const stateColors: Record<string, string> = {
  Open: "var(--success)", "Awaiting finalization": "var(--warning)",
  Finalized: "var(--info)", Cancelled: "var(--error)", Missing: "var(--muted)",
};
const heroCrops = [
  { key: "wheat", label: "Wheat", image: "/harvest/wheat.webp" },
  { key: "rice", label: "Rice", image: "/harvest/rice.webp" },
  { key: "maize", label: "Maize", image: "/harvest/maize.webp" },
] as const;

function status(row: Row, seconds: number) {
  return row.listing.status === 1n && row.listing.closesAt <= BigInt(seconds)
    ? "Awaiting finalization" : statuses[Number(row.listing.status)];
}

function url(row: Row) { return (row.mode === "ForwardAuction" ? "/auctions/" : "/reverse/") + row.id; }

function leadingEth(listing: Listing) {
  return listing.leader === ZeroAddress ? null : Number(formatEther(listing.leadingPrice));
}

type View = "overview" | "market" | "detail" | "activity";

export function Auctions({ view, direction, auctionId, account, liveOnly = false }: { view: View; direction?: Mode; auctionId?: string; account?: string; liveOnly?: boolean }) {
  const inflight = useRef(false);
  const [online, setOnline] = useState(false);
  const [activity, setActivity] = useState<(Bid & { auction: string; direction: Mode })[]>([]);
  const [activityError, setActivityError] = useState("");
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => void }>();
  const [config, setConfig] = useState<Awaited<ReturnType<typeof deployments>>>();
  const [demo, setDemo] = useState<Record<string, Demo>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [bids, setBids] = useState<Bid[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"grid" | "table">("grid");
  const [sort, setSort] = useState("recent");
  const [commodity, setCommodity] = useState("");
  const commodities = Array.from(new Set(Object.values(demo).map((entry) => entry.commodity))).sort();
  const [mode, setMode] = useState<Mode>(direction ?? "ForwardAuction");
  const [tx, setTx] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [seconds, setSeconds] = useState(Math.floor(Date.now() / 1000));

  async function refresh() {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const contracts = await deployments();
      const block = await rpc.getBlock("latest");
      if (block) setSeconds((previous) => Math.max(previous, localChainTime(block.timestamp)));
      const listed = await Promise.all(modes.map(async (kind) => {
        const deployment = contracts[kind];
        const contract = readContract(deployment);
        if (view === "detail") {
          if (kind !== direction || !auctionId || !/^[1-9][0-9]{0,76}$/.test(auctionId)) return [];
          const cursor = BigInt(auctionId);
          if (cursor >= 2n ** 256n) return [];
          const listing: Listing = await contract.getAuction(cursor);
          return listing.status === 0n ? [] : [{ id: cursor, listing, mode: kind, deployment }];
        }
        const count: bigint = await contract.auctionCount();
        const result: Row[] = [];
        for (let cursor = count; cursor > 0n && count - cursor < 50n; cursor--) {
          result.push({ id: cursor, listing: await contract.getAuction(cursor), mode: kind, deployment });
        }
        return result;
      }));
      setConfig(contracts);
      setRows(listed.flat());
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    fetch("/agriculture-demo.json").then((response) => response.ok ? response.json() : []).then((entries: Demo[]) => setDemo(Object.fromEntries(entries.map((item) => [hash(item.reference), item])))).catch(() => {});
    const clock = window.setInterval(() => setSeconds((previous) => Math.max(previous + 1, Math.floor(Date.now() / 1000))), 1000);
    let updates: WebSocket;
    let retry: number;
    let stopped = false;
    function connect() {
      updates = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/member-api/bids");
      updates.addEventListener("open", () => { setOnline(true); void refresh(); });
      updates.addEventListener("message", () => void refresh());
      updates.addEventListener("close", () => {
        if (!stopped) { setOnline(false); retry = window.setTimeout(connect, 3000); }
      });
    }
    connect();
    const fallback = window.setInterval(() => void refresh(), 12000);
    return () => {
      window.clearInterval(clock); stopped = true; window.clearTimeout(retry); updates.close();
      window.clearInterval(fallback);
    };
  }, [view, direction, auctionId]);

  const row = view === "detail" ? rows.find((item) => item.mode === direction && String(item.id) === auctionId) : undefined;
  useEffect(() => {
    let active = true;
    setBids([]);
    if (row) {
      const contract = readContract(row.deployment);
      contract.queryFilter(contract.filters.BidAccepted(row.id), row.deployment.block).then((logs) => {
        if (!active) return;
        setBids(logs.flatMap((log) => "args" in log
          ? [{ wallet: log.args.bidder, price: log.args.price, lot: log.args.lotRef, hash: log.transactionHash, key: log.transactionHash + ":" + log.index }] : []));
      }).catch(() => { if (active) setError("Could not read bid history from the local chain."); });
    }
    return () => { active = false; };
  }, [row]);

  function key(item: Row) { return item.mode + "/" + item.id; }
  function text(form: FormData, field: string) { return String(form.get(field) ?? "").trim(); }

  async function write(deployment: Deployment, action: (contract: Contract) => Promise<{ hash: string; wait: () => Promise<unknown> }>) {
    setBusy(true);
    try {
      await submitTransaction(async () => {
        const connected = await signer();
        return action(new Contract(deployment.address, deployment.abi, connected));
      }, setTx);
      await refresh();
    } finally { setBusy(false); }
  }

  useEffect(() => {
    let active = true;
    setActivity([]);
    setActivityError("");
    if (view !== "activity" || !account || !config) return;
    void Promise.all(modes.map(async (kind) => {
      const deployment = config[kind];
      const contract = readContract(deployment);
      const logs = await contract.queryFilter(contract.filters.BidAccepted(null, account), deployment.block);
      return logs.flatMap((log) => "args" in log ? [{ wallet: log.args.bidder, price: log.args.price, lot: log.args.lotRef,
        hash: log.transactionHash, key: log.transactionHash + ":" + log.index, auction: String(log.args.id), direction: kind, block: log.blockNumber, index: log.index }] : []);
    })).then((groups) => { if (active) setActivity(groups.flat().sort((a, b) => b.block - a.block || b.index - a.index)); })
      .catch(() => { if (active) setActivityError("Bid history is temporarily unavailable."); });
    return () => { active = false; };
  }, [view, account, config]);

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config) return;
    const form = new FormData(event.currentTarget);
    setPendingAction({ label: (mode === "ForwardAuction" ? "Forward sale" : "Reverse purchase") + " | " + text(form, "subject") + " | " + text(form, "price") + " test ETH total | " + text(form, "minutes") + " minutes | Hardhat 31337", run: () => void write(config[mode], async (contract) => {
      const block = await rpc.getBlock("latest");
      if (!block) throw new Error("Local chain time is unavailable.");
      return contract.create(hash(text(form, "subject")), deadlineFromLatest(block.timestamp, 60 * Number(text(form, "minutes"))), parseTotalEth(text(form, "price")));
    }) });
  }

  function participate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!row) return;
    const form = new FormData(event.currentTarget);
    setPendingAction({ label: "Submit " + text(form, "price") + " test ETH as the total offer price?", run: () => void write(row.deployment, (contract) => row.mode === "ForwardAuction"
      ? contract.bid(row.id, parseTotalEth(text(form, "price")))
      : contract.offer(row.id, parseTotalEth(text(form, "price")), hash(text(form, "lot")))) });
  }

  const visible = rows.filter((item) => (!liveOnly || status(item, seconds) === "Open") && (!commodity || demo[item.listing.subjectRef]?.commodity === commodity) && (!direction || item.mode === direction) && (filter === "all" || filter === item.mode || filter === status(item, seconds))
    && (key(item) + item.listing.subjectRef + (demo[item.listing.subjectRef]?.commodity ?? "")).toLowerCase().includes(search.trim().toLowerCase()));
  if (sort === "deadline") visible.sort((a, b) => Number(a.listing.closesAt - b.listing.closesAt));
  if (sort === "price") visible.sort((a, b) => a.listing.leadingPrice < b.listing.leadingPrice ? -1 : a.listing.leadingPrice > b.listing.leadingPrice ? 1 : 0);
  const details = row ? demo[row.listing.subjectRef] : undefined;

  /* ---------- confirmed chain analytics (all derived from rows) ---------- */
  const stateSegments = stateOrder
    .map((state) => ({ label: state, value: rows.filter((item) => status(item, seconds) === state).length, color: stateColors[state] }))
    .filter((segment) => segment.label !== "Missing" || segment.value > 0);
  const activeState = stateOrder.find((state) => state === filter);

  const priceGroups = new Map<string, { crop: string; count: number; best: number }>();
  let bidCount = 0;
  rows.forEach((item) => {
    const eth = leadingEth(item.listing);
    if (eth === null || !Number.isFinite(eth)) return;
    bidCount += 1;
    const crop = demo[item.listing.subjectRef]?.commodity ?? "Unlabelled lots";
    const group = priceGroups.get(crop) ?? { crop, count: 0, best: 0 };
    group.count += 1;
    group.best = Math.max(group.best, eth);
    priceGroups.set(crop, group);
  });
  const priceBars: MixBar[] = [...priceGroups.values()].sort((a, b) => b.best - a.best).map((group) => ({
    key: group.crop, label: group.crop, value: Number(group.best.toFixed(6)), display: `${group.best.toFixed(3)} ETH`,
    secondary: `${group.count} confirmed leading bid${group.count === 1 ? "" : "s"}`, image: cropImage(group.crop),
  }));

  const openCount = rows.filter((item) => status(item, seconds) === "Open").length;
  const awaitingCount = rows.filter((item) => status(item, seconds) === "Awaiting finalization").length;
  const mosaic = heroCrops.map((item) => ({
    ...item, count: rows.filter((entry) => cropKey(demo[entry.listing.subjectRef]?.commodity) === item.key).length,
  }));
  const reverseContext = direction === "ReverseAuction";
  const stateLabel = (state: string) => state === "Open" ? "Open now" : state;

  const analytics = <div className="auc-analytics">
    <section className="mkt-card" aria-label="Auction status mix">
      <header className="mkt-card-head">
        <div className="mkt-card-title">
          <span className="mkt-card-icon"><Gavel size={18} aria-hidden="true" /></span>
          <div><h2>Auction status mix</h2><p>Confirmed chain state{rows.length ? ` | ${rows.length} auction${rows.length === 1 ? "" : "s"} tracked` : ""}</p></div>
        </div>
      </header>
      {!rows.length && <p className="sc-muted">No auctions have been created on this deployment yet.</p>}
      <StatusDonut segments={stateSegments} totalLabel="Auctions" active={activeState}
        onSelect={(label) => setFilter((current) => current === label ? "all" : label)} />
      <p className="mkt-chart-hint">Select a status in the chart or legend to filter the {view === "overview" ? "recent list" : "catalogue"}; select it again to show all auctions.</p>
    </section>
    <section className="mkt-card" aria-label="Leading prices by commodity">
      <header className="mkt-card-head">
        <div className="mkt-card-title">
          <span className="mkt-card-icon"><TrendingUp size={18} aria-hidden="true" /></span>
          <div><h2>Leading prices by commodity</h2><p>Top confirmed bid per lot group | {bidCount} auction{bidCount === 1 ? "" : "s"} with bids</p></div>
        </div>
      </header>
      <MixBars items={priceBars} activeKey={view === "market" ? commodity || undefined : undefined}
        onPick={view === "market" ? (crop) => setCommodity((current) => current === crop ? "" : crop) : undefined}
        emptyText="No confirmed leading bids yet. Once a bid or supplier offer is confirmed on chain it appears here." />
      <div className="mkt-mix-foot"><span><i aria-hidden="true" />Bar length is the highest leading price in test ETH</span><span>{view === "market" ? "Click a commodity to filter" : "Confirmed chain state"}</span></div>
    </section>
  </div>;

  const hero = <section className="auc-hero" aria-labelledby="auc-hero-title">
    <div className="auc-hero-copy">
      <span className="mkt-hero-eyebrow"><span className="mkt-live-dot" aria-hidden="true" />{liveOnly ? "Live now on chain" : reverseContext ? "Reverse auction house" : "On-chain auction house"}</span>
      <h2 id="auc-hero-title">{liveOnly ? <>Open auctions, <em>closing soon.</em></> : reverseContext ? <>Purchase requests, <em>supplier offers.</em></> : <>Forward sales and reverse requests, <em>priced on chain.</em></>}</h2>
      <p>{liveOnly ? "Follow every open forward sale and reverse request on the local network. Leading prices and deadlines refresh from confirmed chain state."
        : reverseContext ? "Buyers publish a purchase request with a ceiling price and suppliers undercut it with offers. Compare open requests, then submit your best price on chain."
          : "Browse confirmed auction listings, compare leading prices and deadlines, then create a sale or purchase request of your own on the local chain."}</p>
      <div className="auc-hero-stats">
        <div><small>Open now</small><strong>{openCount.toLocaleString()}</strong></div>
        <div><small>Awaiting finalization</small><strong>{awaitingCount.toLocaleString()}</strong></div>
        <div><small>Auctions tracked</small><strong>{rows.length.toLocaleString()}</strong></div>
      </div>
      <div className="auc-hero-actions">
        {liveOnly
          ? <Link className="mkt-hero-btn is-primary" to="/auctions#create-auction">Create auction</Link>
          : <a className="mkt-hero-btn is-primary" href="#create-auction">Create {reverseContext ? "purchase request" : "auction"}</a>}
        {liveOnly ? <Link className="mkt-hero-btn" to="/auctions">Full auction marketplace</Link>
          : reverseContext ? <Link className="mkt-hero-btn" to="/auctions">Forward sales</Link>
            : <Link className="mkt-hero-btn" to="/live">Open live auctions</Link>}
      </div>
    </div>
    <div className="auc-hero-mosaic" aria-hidden="true">
      {mosaic.map((item) => <figure key={item.key}>
        <SafeImage src={item.image} alt="" width={480} height={720} loading="eager" />
        <figcaption><small>{item.count} auction{item.count === 1 ? "" : "s"}</small>{item.label}</figcaption>
      </figure>)}
    </div>
  </section>;

  return <div className="auc-page">
    <div className="auc-status-row">
      <span className="status-pill">{online ? "Live bid updates" : "Polling chain while reconnecting"}</span>
      <button className="secondary" onClick={() => void refresh()}>Refresh chain data</button>
    </div>
    {error && <p role="alert" className="notice">{error}</p>}
    {tx && <p className="toast" role="status"><span>{tx}</span><button aria-label="Dismiss transaction message" onClick={() => setTx("")}>Dismiss</button></p>}
    {pendingAction && <ConfirmAction cancel={() => setPendingAction(undefined)} confirm={() => {
      setPendingAction(undefined);
      pendingAction.run();
    }}>{pendingAction.label}</ConfirmAction>}

    {view === "activity" && <section className="panel auc-activity grid gap-3">
      <div className="auc-activity-head">
        <h2><Activity size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".45rem" }} />Confirmed bid history</h2>
        <span className="status-pill">Local chain records</span>
      </div>
      {activityError && <p role="alert">{activityError}</p>}
      {!account ? <p className="muted">Connect a wallet to see its confirmed bids and offers.</p> : loading ? <p role="status">Loading local chain...</p> : !activity.length ? <p className="muted">This wallet has no confirmed bids or offers.</p> :
        <div className="overflow-x-auto"><table><thead><tr><th>Trade</th><th>Total (test ETH)</th><th>Lot reference</th><th>Transaction</th></tr></thead><tbody>
          {activity.map((bid) => <tr key={bid.key}><td><Link className="table-link" to={(bid.direction === "ForwardAuction" ? "/auctions/" : "/reverse/") + bid.auction}>{bid.direction === "ForwardAuction" ? "Bid" : "Offer"} #{bid.auction}</Link></td><td className="technical">{showTotalEth(bid.price)}</td><td className="technical break-all">{bid.lot}</td><td><TransactionReference hash={bid.hash} /></td></tr>)}
        </tbody></table></div>}
    </section>}

    {view === "overview" && <div className="overview-strip">
      {["Open", "Awaiting finalization", "Finalized"].map((state) => <div key={state}>
        <p className="muted">{stateLabel(state)}</p><strong className="result">{loading || error ? "-" : rows.filter((item) => status(item, seconds) === state).length}</strong>
      </div>)}
    </div>}

    {view === "market" && hero}

    {view !== "detail" && view !== "activity" && !loading && !error && analytics}

    {(view === "overview" || view === "market") && <section className="panel auc-catalogue grid gap-4">
      <div className="auc-catalogue-head">
        <h2>{view === "overview" ? "Recent on-chain auctions" : liveOnly ? "Open auctions right now" : reverseContext ? "Reverse auction requests" : "Auction catalogue"}</h2>
        {view === "market" && <div className="auc-view-toggle" role="group" aria-label="Listing view">
          <button aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid2X2 size={17} aria-hidden="true" /></button>
          <button aria-label="Table view" aria-pressed={layout === "table"} onClick={() => setLayout("table")}><List size={17} aria-hidden="true" /></button>
        </div>}
      </div>
      <div className="auc-toolbar">
        <input aria-label="Search auctions" placeholder="Commodity, ID, or lot reference" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select aria-label="Filter auctions" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">All auctions</option><option value="ForwardAuction">Forward</option><option value="ReverseAuction">Reverse</option><option>Open</option><option>Awaiting finalization</option><option>Finalized</option><option>Cancelled</option>
        </select>
        {view === "market" && <>
          <select aria-label="Commodity" value={commodity} onChange={(event) => setCommodity(event.target.value)}><option value="">All commodities</option>{commodities.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Sort auctions" value={sort} onChange={(event) => setSort(event.target.value)}><option value="recent">Chain catalogue order</option><option value="deadline">Closing soonest</option><option value="price">Lowest leading price</option></select>
        </>}
      </div>
      {loading ? <div role="status" aria-label="Loading local chain" className="grid gap-2"><div className="skeleton"/><div className="skeleton"/></div> : visible.length === 0 ? <p className="auc-empty">No matching auctions. Try clearing the search, status or commodity filters.</p> : view === "market" && layout === "grid" ?
        <div className="auc-grid">
          {visible.map((item, index) => {
            const info = demo[item.listing.subjectRef];
            const state = status(item, seconds);
            const leading = leadingEth(item.listing);
            const forward = item.mode === "ForwardAuction";
            const title = info?.commodity ?? (forward ? "Forward sale #" : "Reverse request #") + item.id;
            return <article className="auc-tile" key={key(item)} data-mode={item.mode} data-state={state} style={{ "--i": index % 9 } as CSSProperties}>
              <div className="auc-tile-media">
                <SafeImage src={cropImage(info?.commodity)} className="auc-tile-img" width={720} height={405} loading={index < 4 ? "eager" : "lazy"}
                  alt={info ? `Illustrative ${info.commodity} harvest photograph for this demo auction` : `Illustrative harvest photograph for auction #${item.id}`} />
                <span className="auc-tile-state" data-state={state}>{state}</span>
                <span className="auc-tile-mode">{forward ? "Forward sale" : "Reverse request"}</span>
                <span className="auc-tile-id">#{String(item.id)}</span>
              </div>
              <div className="auc-tile-body">
                <span className="auc-tile-kicker">{info ? "Demo lot metadata" : forward ? "Forward auction" : "Purchase request"}</span>
                <h3>{title}</h3>
                <p className="auc-tile-meta">{info ? `${info.quantity} | ${info.grade}` : "Quantity and grade unavailable"}</p>
                <dl className="auc-tile-stats">
                  <div><dt>{forward ? "Leading bid" : "Best supplier offer"}</dt>
                    <dd className="amount-mark">{leading === null
                      ? "No confirmed offers"
                      : <><img src="/brand/ethereum.svg" width={15} height={15} alt="" aria-hidden="true" />{showTotalEth(item.listing.leadingPrice)}</>}</dd></div>
                  <div><dt>Time left</dt><dd><span className="auc-tile-time"><Clock3 size={14} aria-hidden="true" />{countdown(Number(item.listing.closesAt) - seconds)}</span></dd></div>
                </dl>
                <p className="auc-tile-owner"><span>{info?.owner ?? "Participant"}</span>{info && <><span aria-hidden="true">|</span><span>{info.participant}</span></>}{!info && <span className="technical break-all">{item.listing.creator}</span>}</p>
                <p className="auc-tile-owner technical break-all" title={item.listing.subjectRef}>{item.listing.subjectRef.slice(0, 14)}...{item.listing.subjectRef.slice(-6)}</p>
                <Link className="auc-tile-link" to={url(item)} aria-label={`View ${title} ${forward ? "auction" : "request"}`}>View {forward ? "auction" : "request"} <ArrowUpRight size={15} aria-hidden="true" /></Link>
              </div>
            </article>;
          })}
        </div> :
        <div className="overflow-x-auto"><table className="catalogue-table"><thead><tr><th>Auction</th><th>Status</th><th>Leading price (test ETH)</th><th>Time left</th></tr></thead>
        <tbody>{(view === "overview" ? visible.slice(0, 5) : visible).map((item) => {
          const info = demo[item.listing.subjectRef];
          return <tr key={key(item)}>
            <td className="catalogue-title"><div className="auc-table-cell">
              <SafeImage src={cropImage(info?.commodity)} alt="" width={72} height={72} />
              <div><Link className="table-link" to={url(item)}>{item.mode === "ForwardAuction" ? "Forward" : "Reverse"} #{String(item.id)}</Link>
                {info && <div className="muted">{info.commodity} | {info.quantity} | {info.grade}</div>}</div>
            </div></td>
            <td data-label="Status"><span className="status-pill">{status(item, seconds)}</span></td><td data-label="Leading price">{item.listing.leader === ZeroAddress ? "No bids" : showTotalEth(item.listing.leadingPrice)}</td>
            <td data-label="Time left">{countdown(Number(item.listing.closesAt) - seconds)}</td>
          </tr>;
        })}</tbody></table></div>}
      <p className="muted">Showing up to 50 recent auctions per contract.</p>
    </section>}

    {view === "market" && !liveOnly && <form id="create-auction" className="panel trade-form grid gap-3" onSubmit={create}>
      <h2>Create auction or purchase request</h2>
      {!direction && <label>Type <select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
        <option value="ForwardAuction">Forward sale</option><option value="ReverseAuction">Reverse purchase request</option>
      </select></label>}
      <label>{mode === "ForwardAuction" ? "Lot reference" : "Purchase request reference"} <input required name="subject" maxLength={150} /></label>
      <label>{mode === "ForwardAuction" ? "Minimum" : "Maximum"} total price (test ETH) <input required name="price" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,18})?" /></label>
      <label>Duration (minutes) <input required type="number" name="minutes" min="1" max="10080" defaultValue="30" /></label>
      <button className="primary" disabled={!config || busy}>Create on chain</button>
    </form>}
    {view === "detail" && !row && <section className="panel">{loading ? <div className="skeleton" role="status" aria-label="Loading auction"/> : <p>No auction found for this ID.</p>}</section>}
    {row && <div className="trade-detail">
      <section className="panel grid gap-3">
        <figure className="auc-trade-banner">
          <SafeImage className="trade-photo" src={cropImage(details?.commodity)} width={1280} height={960} loading="eager"
            alt={details ? `Illustrative ${details.commodity} harvest photograph for this demo auction` : "Illustrative harvest photograph for this auction"} />
          <span className="auc-trade-banner-flag">{row.mode === "ForwardAuction" ? "Forward sale" : "Reverse request"} #{String(row.id)}</span>
          <figcaption>{details ? `${details.commodity} | demo lot illustration` : "Illustrative harvest photography"}</figcaption>
        </figure>
        <span className="status-pill justify-self-start">{status(row, seconds)}</span>
        <h2>{details?.commodity ?? "Auction #" + row.id}</h2>
        <dl className="grid gap-3">
          <div><dt>{row.mode === "ForwardAuction" ? "Seller" : "Buyer"}</dt><dd className="break-all">{details?.owner ?? row.listing.creator}</dd></div>
          <div><dt>Lot or request reference</dt><dd className="technical break-all">{row.listing.subjectRef}</dd></div>
          <div><dt>Quantity and grade</dt><dd>{details ? details.quantity + " | " + details.grade + " (demo)" : "Unavailable from the current trading record"}</dd></div>
          <div><dt>Quality verification</dt><dd>Linked certificate unavailable</dd></div>
          {row.listing.status === 3n && <div><dt>Winning wallet</dt><dd className="technical break-all">{row.listing.leader === ZeroAddress ? "No winning offer" : row.listing.leader}</dd></div>}
        </dl>
        <Link className="table-link" to="/certificates">Verify a certificate</Link>
      </section>
      <section className="panel trade-ticket grid gap-3">
        <h2>{row.mode === "ForwardAuction" ? "Place a bid" : "Submit a supplier offer"}</h2>
        <dl className="grid gap-2">
          <div><dt>{row.mode === "ForwardAuction" ? "Leading bid" : "Best offer"}</dt><dd className="result amount-mark"><img src="/brand/ethereum.svg" width="20" height="20" alt="" aria-hidden="true" />{row.listing.leader === ZeroAddress ? "No bids yet" : showTotalEth(row.listing.leadingPrice)}</dd></div>
          <div><dt>{row.mode === "ForwardAuction" ? "Sale floor" : "Purchase ceiling"} (test ETH)</dt><dd className="technical">{showTotalEth(row.listing.priceLimit)}</dd></div>
          <div><dt>Time left</dt><dd className="technical">{countdown(Number(row.listing.closesAt) - seconds)}</dd></div>
        </dl>
        <p className="muted">{row.mode === "ForwardAuction" ? "Buyers must beat the leading bid by at least 1 wei." : "Suppliers must undercut the leading offer and stay within the buyer's ceiling."} Hardhat development network.</p>
      {status(row, seconds) === "Open" && <form className="grid gap-3" onSubmit={participate}>
        <label>Total price (test ETH) <input required name="price" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,18})?" /></label>
        {row.mode === "ReverseAuction" && <label>Supplier lot reference <input required name="lot" maxLength={150} /></label>}
        <button className="primary" disabled={busy}>{row.mode === "ForwardAuction" ? "Submit bid" : "Submit offer"}</button>
      </form>}
      {status(row, seconds) === "Awaiting finalization" && <button className="primary" disabled={busy} onClick={() => setPendingAction({label: "Finalize this auction and record the winning offer?", run: () => void write(row.deployment, (contract) => contract.finalize(row.id))})}>Finalize on chain</button>}
      </section><section className="panel trade-history grid gap-3">
      {demo[row.listing.subjectRef] && <p className="muted">Demo: {demo[row.listing.subjectRef].owner} and {demo[row.listing.subjectRef].participant}</p>}<h3 className="font-bold">Confirmed bids and offers</h3><BidTrend prices={bids.map((event) => event.price)} />
      {bids.length ? <div className="overflow-x-auto"><table><thead><tr><th>Wallet</th><th>Total price (test ETH)</th><th>Lot reference</th><th>Transaction</th></tr></thead><tbody>
        {bids.map((bid) => <tr key={bid.key}><td className="technical">{bid.wallet}</td><td className="technical">{showTotalEth(bid.price)}</td><td className="technical">{bid.lot}</td><td><TransactionReference hash={bid.hash} /></td></tr>)}
      </tbody></table></div> : <p>No confirmed bids.</p>}
    </section></div>}
  </div>;
}
