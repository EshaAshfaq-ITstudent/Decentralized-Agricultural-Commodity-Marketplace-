import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { id } from "ethers";
import { ChartNoAxesCombined, ClipboardCheck, Clock3, Eye, Leaf, MapPin, PackageSearch, ShieldCheck, X } from "lucide-react";
import { ConfirmAction } from "./ConfirmAction";
import { useOwnWallet } from "./agroWallet";
import { Sparkline } from "./LiveKit";
import { HashText, Kpis, Notice, ScPage, SyncRing, WalletPanel, delay } from "./SupplyUI";
import { api, same, short } from "./supply";
import {
  CROPS, MARKETS, ROLES, explainMarketplace, marketContracts, sendMarketplace,
  type CommodityBatch, type ListingPage, type ListingRow, type PriceHistory, type PricePoint, type Role,
} from "./marketplace";
import {
  CropShowcase, cropImage, MarketTicker, MixBars, SafeImage, TrendChart,
  type ChartPoint, type MixBar, type TickerItem, type TrendSnapshot,
} from "./MarketVisuals";
import "./marketplace.css";

type Tab = "catalogue" | "lots" | "inspection" | "roles";
type Pending = { title: string; text: string; run: () => Promise<void> };
type Filters = { crop: string; grade: string; location: string; minPrice: string; maxPrice: string };
type Snapshot = TrendSnapshot & { points: PricePoint[] };
const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const EMPTY_FILTERS: Filters = { crop: "", grade: "", location: "", minPrice: "", maxPrice: "" };
const cropName = (crop: string) => crop.toUpperCase();

const tabs: { key: Tab; label: string; icon: typeof Leaf }[] = [
  { key: "catalogue", label: "Catalogue", icon: Leaf },
  { key: "lots", label: "My lots", icon: PackageSearch },
  { key: "inspection", label: "Inspector queue", icon: ClipboardCheck },
  { key: "roles", label: "Participant roles", icon: ShieldCheck },
];

function dayLabel(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString([], { day: "2-digit", month: "short" }) : value;
}

function percent(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

/* ---------- catalogue price pulse and crop mix ---------- */

function PricePulseCard({ crop, market, days, onCrop, onMarket, onDays, history, loading, error }: {
  crop: string; market: string; days: string;
  onCrop: (crop: string) => void; onMarket: (market: string) => void; onDays: (days: string) => void;
  history?: PriceHistory; loading: boolean; error: string;
}) {
  const points = history?.points ?? [];
  const chartPoints: ChartPoint[] = points.map((point) => ({ label: dayLabel(point.date), value: point.price }));
  const latest = points.length ? points[points.length - 1].price : 0;
  const previous = points.length > 1 ? points[points.length - 2].price : latest;
  const change = previous ? ((latest - previous) / previous) * 100 : 0;
  const high = points.length ? Math.max(...points.map((point) => point.price)) : 0;
  const low = points.length ? Math.min(...points.map((point) => point.price)) : 0;
  return <section className="mkt-card mkt-chart-card" aria-label="Crop price pulse">
    <header className="mkt-card-head">
      <div className="mkt-card-title">
        <span className="mkt-card-icon"><ChartNoAxesCombined size={18} aria-hidden="true" /></span>
        <div><h2>Crop price pulse</h2><p>{crop} | {market} | {history?.simulated ? "Simulated demo history" : "Recorded price history"}</p></div>
      </div>
      <div className="mkt-card-tools">
        <div className="mkt-chip-set" role="group" aria-label="Chart crop">
          {CROPS.map((item) => <button type="button" key={item} className="mkt-chip" aria-pressed={crop === item} onClick={() => onCrop(item)}>{item}</button>)}
        </div>
        <div className="mkt-chip-set" role="group" aria-label="Chart history window">
          {[["30", "30D"], ["90", "90D"], ["180", "180D"], ["365", "1Y"]].map(([value, label]) => <button type="button" key={value} className="mkt-chip" aria-pressed={days === value} onClick={() => onDays(value)}>{label}</button>)}
        </div>
        <select className="mkt-select" aria-label="Chart market" value={market} onChange={(event) => onMarket(event.target.value)}>
          {MARKETS.map((item) => <option key={item}>{item}</option>)}
        </select>
      </div>
    </header>
    {loading ? <div className="skeleton mkt-chart-skeleton" role="status" aria-label="Loading price chart" />
      : error ? <p className="sc-note" data-tone="bad" role="alert">{error}</p>
      : !points.length ? <p className="mkt-chart-empty">No recorded prices for {crop} in {market} yet.</p>
      : <>
        <TrendChart points={chartPoints} unit="/kg" ariaLabel={`${crop} price per kg in ${market} over the last ${days} days`} />
        <div className="mkt-chart-stats">
          <div className="mkt-chart-stat"><small>Latest</small><strong>{latest.toFixed(2)}<em>/kg</em></strong></div>
          <div className="mkt-chart-stat"><small>Day change</small><strong className={change >= 0 ? "is-up" : "is-down"}>{percent(change)}</strong></div>
          <div className="mkt-chart-stat"><small>Window high</small><strong>{high.toFixed(2)}<em>/kg</em></strong></div>
          <div className="mkt-chart-stat"><small>Window low</small><strong>{low.toFixed(2)}<em>/kg</em></strong></div>
          <div className="mkt-chart-stat"><small>Points</small><strong>{points.length}</strong></div>
        </div>
      </>}
    <p className="mkt-chart-hint">Hover or focus the chart, then use the left and right arrow keys to inspect every recorded point.</p>
  </section>;
}

function CropMixCard({ listings, total, activeCrop, onPick }: {
  listings: ListingRow[]; total: number; activeCrop: string; onPick: (crop: string) => void;
}) {
  const grouped = new Map<string, { kg: number; value: number; count: number }>();
  listings.forEach((listing) => {
    const batch = listing.batch;
    if (!batch) return;
    const key = cropName(batch.crop);
    const current = grouped.get(key) ?? { kg: 0, value: 0, count: 0 };
    current.kg += batch.quantityKg;
    current.value += batch.quantityKg * listing.pricePerKg;
    current.count += 1;
    grouped.set(key, current);
  });
  const items: MixBar[] = [...grouped.entries()].sort((a, b) => b[1].kg - a[1].kg).map(([crop, group]) => ({
    key: crop,
    label: crop.charAt(0) + crop.slice(1).toLowerCase(),
    secondary: `${group.count} lot${group.count === 1 ? "" : "s"} | avg ${Math.round(group.value / Math.max(1, group.kg)).toLocaleString()} tokens/kg`,
    value: group.kg,
    display: `${group.kg.toLocaleString()} kg`,
    image: cropImage(crop),
  }));
  return <section className="mkt-card mkt-mix-card" aria-label="Listed crop mix">
    <header className="mkt-card-head">
      <div className="mkt-card-title">
        <span className="mkt-card-icon"><Leaf size={18} aria-hidden="true" /></span>
        <div><h3>Listed crop mix</h3><p>{total} live listing{total === 1 ? "" : "s"} in the current search</p></div>
      </div>
    </header>
    <MixBars items={items} onPick={onPick} activeKey={activeCrop || undefined} emptyText="No listed lots match this search. Clear the filters to see the crop mix." />
    <div className="mkt-mix-foot"><span><i aria-hidden="true" />Bar length is quantity offered</span><span>Click a crop to filter</span></div>
  </section>;
}

/* ---------- quick view dialog ---------- */

function QuickView({ listing, trend, canReserve, busy, walletAddress, onClose, onReserve }: {
  listing: ListingRow; trend?: Snapshot; canReserve: (listing: ListingRow) => boolean; busy: boolean; walletAddress: string;
  onClose: () => void; onReserve: (listing: ListingRow) => void;
}) {
  const batch = listing.batch;
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCloseRef.current(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);
  if (!batch) return null;
  return createPortal(<div className="mkt-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="mkt-modal" role="dialog" aria-modal="true" aria-labelledby="mkt-quick-title">
      <div className="mkt-modal-media">
        <SafeImage src={cropImage(batch.crop)} alt={`${batch.crop} lot at ${batch.location}`} loading="eager" width={720} height={720} />
        <div className="mkt-modal-badges">
          <span className="sc-pill" data-tone={listing.status === "ACTIVE" ? "ok" : "warn"}>{listing.status}</span>
          {batch.verified && <span className="sc-pill" data-tone="ok">Inspector verified</span>}
        </div>
        <div className="mkt-modal-caption"><strong>{batch.crop} | Grade {batch.grade}</strong><span>{batch.location}</span></div>
      </div>
      <div className="mkt-modal-body">
        <button ref={closeRef} type="button" className="mkt-modal-close" aria-label="Close quick view" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        <span className="mkt-modal-kicker">Batch {batch.batchCode}</span>
        <h2 id="mkt-quick-title">{batch.crop} whole lot</h2>
        <div className="mkt-modal-price-row">
          <strong>{listing.pricePerKg.toLocaleString()}<small>tokens / kg</small></strong>
          <span>Total {(listing.pricePerKg * batch.quantityKg).toLocaleString()} tokens</span>
        </div>
        <dl className="mkt-modal-grid">
          <div><dt>Quantity</dt><dd>{batch.quantityKg.toLocaleString()} kg</dd></div>
          <div><dt>Grade</dt><dd>Grade {batch.grade}</dd></div>
          <div><dt>Location</dt><dd>{batch.location}</dd></div>
          <div><dt>Seller</dt><dd className="sc-mono" title={batch.seller}>{short(batch.seller)}</dd></div>
          <div><dt>Lot reference</dt><dd><HashText value={batch.lotRef} compact /></dd></div>
          <div><dt>Certificate</dt><dd>{batch.certificateHash ? <HashText value={batch.certificateHash} compact /> : "Awaiting verification"}</dd></div>
        </dl>
        {trend && trend.points.length > 1 && <div className="mkt-modal-trend">
          <Sparkline values={trend.points.map((point) => point.price)} width={120} height={28} tone="var(--action)" label={`${batch.crop} 30 day price trend`} />
          <span><strong>{trend.latest.toFixed(2)}</strong> /kg market snapshot</span>
          <em data-dir={trend.change >= 0 ? "up" : "down"}>{percent(trend.change)}</em>
        </div>}
        <div className="mkt-modal-actions">
          {canReserve(listing)
            ? <button type="button" className="primary sc-btn" disabled={busy} onClick={() => { onReserve(listing); onClose(); }}>Reserve this lot</button>
            : <p className="mkt-modal-note">{same(batch.seller, walletAddress) ? "This is your own listing. Manage it from My lots." : listing.status !== "ACTIVE" ? `This listing is ${listing.status.toLowerCase()} and cannot be reserved.` : "A verified buyer wallet is needed to reserve this lot."}</p>}
          <button type="button" className="secondary sc-btn" onClick={onClose}>Close</button>
        </div>
        <p className="mkt-modal-note">Reservations are signed by your unlocked AgroTrust wallet and confirmed on the local chain.</p>
      </div>
    </section>
  </div>, document.body);
}

/* ---------- tabs ---------- */

function LotPill({ lot, listing }: { lot: CommodityBatch; listing?: ListingRow }) {
  const sold = lot.listings?.some((item) => item.status === "SOLD");
  if (!lot.verified) return <span className="sc-pill" data-tone="warn">Awaiting inspection</span>;
  if (listing?.status === "RESERVED") return <span className="sc-pill" data-tone="warn" data-live="true">Reserved</span>;
  if (listing?.status === "ACTIVE") return <span className="sc-pill" data-tone="ok">Listed</span>;
  if (sold) return <span className="sc-pill" data-tone="idle">Sold</span>;
  return <span className="sc-pill" data-tone="info">Verified, not listed</span>;
}

function Catalogue({ listings, total, filters, setFilters, onSearch, onClear, loading, error, canReserve, onReserve, onQuickView, onQuickCrop, busy, walletAddress, trends }: {
  listings: ListingRow[]; total: number; filters: Filters; setFilters: (next: Filters) => void;
  onSearch: () => void; onClear: () => void; loading: boolean; error: string;
  canReserve: (listing: ListingRow) => boolean; onReserve: (listing: ListingRow) => void; onQuickView: (listing: ListingRow) => void;
  onQuickCrop: (crop: string) => void; busy: boolean; walletAddress: string; trends: Partial<Record<string, PricePoint[]>>;
}) {
  return <>
    <section className="sc-panel mkt-catalogue-filter" id="direct-catalogue">
      <div className="mkt-catalogue-head">
        <div>
          <h2><Leaf size={18} aria-hidden="true" />Browse verified lots</h2>
          <p className="sc-muted">Filter live listings by crop, grade, location and price. Whole lots only.</p>
        </div>
        <div className="mkt-crop-chips" role="group" aria-label="Quick crop filter">
          <button type="button" className={"mkt-crop-chip" + (!filters.crop ? " is-active" : "")} aria-pressed={!filters.crop} onClick={() => onQuickCrop("")}>All crops</button>
          {CROPS.map((crop) => <button type="button" key={crop} className={"mkt-crop-chip" + (filters.crop === crop ? " is-active" : "")} aria-pressed={filters.crop === crop} onClick={() => onQuickCrop(crop)}>
            <SafeImage src={cropImage(crop)} alt="" width={40} height={40} />{crop.charAt(0) + crop.slice(1).toLowerCase()}
          </button>)}
        </div>
      </div>
      <form className="sc-form mkt-filter-form" onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
        <label>Crop<select value={filters.crop} onChange={(event) => setFilters({ ...filters, crop: event.target.value })}>
          <option value="">All crops</option>{CROPS.map((crop) => <option key={crop} value={crop}>{crop}</option>)}</select></label>
        <label>Grade<select value={filters.grade} onChange={(event) => setFilters({ ...filters, grade: event.target.value })}>
          <option value="">Any grade</option>{[1, 2, 3, 4, 5].map((grade) => <option key={grade} value={grade}>{grade}</option>)}</select></label>
        <label>Location<input value={filters.location} maxLength={120} placeholder="e.g. Lahore" onChange={(event) => setFilters({ ...filters, location: event.target.value })} /></label>
        <label>Min price / kg<input type="number" min="0" step="1" value={filters.minPrice} onChange={(event) => setFilters({ ...filters, minPrice: event.target.value })} /></label>
        <label>Max price / kg<input type="number" min="0" step="1" value={filters.maxPrice} onChange={(event) => setFilters({ ...filters, maxPrice: event.target.value })} /></label>
        <div className="sc-actions mkt-filter-actions">
          <button className="primary sc-btn" disabled={loading}>{loading ? "Searching..." : "Search lots"}</button>
          <button type="button" className="secondary sc-btn" onClick={onClear}>Clear</button>
        </div>
      </form>
      {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}
    </section>

    <section className="sc-panel mkt-listings-panel" aria-label="Available listings">
      <header className="mkt-listings-head">
        <div>
          <h2>Available lots <span className="sc-muted">({total})</span></h2>
          <p className="sc-muted">Inspector-verified stock, fixed price per kg, whole lots only.</p>
        </div>
        <span className="mkt-listings-pill"><Clock3 size={14} aria-hidden="true" />Live on-chain catalogue</span>
      </header>
      {loading ? <div className="mkt-lot-grid" role="status" aria-label="Loading listings">{Array.from({ length: 3 }, (_, index) => <div className="skeleton mkt-lot-skeleton" key={index} />)}</div> :
        !listings.length ? <p className="sc-empty">No lots match these filters. Try widening the price range or clearing the search.</p> :
          <div className="mkt-lot-grid" role="list">
            {listings.map((listing, index) => {
              const batch = listing.batch;
              if (!batch) return null;
              const snapshotPoints = trends[cropName(batch.crop)] ?? [];
              const last = snapshotPoints[snapshotPoints.length - 1]?.price;
              const prev = snapshotPoints[snapshotPoints.length - 2]?.price ?? last;
              const change = last && prev ? ((last - prev) / prev) * 100 : 0;
              return <article className="mkt-lot-card" role="listitem" key={listing.id} style={delay(index)} data-crop={cropName(batch.crop).toLowerCase()}>
                <div className="mkt-lot-media">
                  <SafeImage src={cropImage(batch.crop)} alt={`${batch.crop} lot at ${batch.location}`} width={720} height={720} className="mkt-lot-img" />
                  <span className="mkt-lot-status" data-status={listing.status}>{listing.status}</span>
                  {batch.verified && <span className="mkt-lot-verified"><ShieldCheck size={13} aria-hidden="true" />Verified</span>}
                  <span className="mkt-lot-grade">Grade {batch.grade}</span>
                </div>
                <div className="mkt-lot-body">
                  <div className="mkt-lot-title-row">
                    <div><span className="mkt-lot-kicker">{batch.crop} whole lot</span><h3>{batch.crop} <small>{batch.batchCode}</small></h3></div>
                    <div className="mkt-lot-price"><strong>{listing.pricePerKg.toLocaleString()}</strong><small>tokens / kg</small></div>
                  </div>
                  <p className="mkt-lot-location"><MapPin size={14} aria-hidden="true" />{batch.location}</p>
                  <dl className="mkt-lot-meta">
                    <div><dt>Quantity</dt><dd>{batch.quantityKg.toLocaleString()} kg</dd></div>
                    <div><dt>Lot total</dt><dd>{(listing.pricePerKg * batch.quantityKg).toLocaleString()} tokens</dd></div>
                    <div><dt>Seller</dt><dd className="sc-mono" title={batch.seller}>{short(batch.seller)}</dd></div>
                    <div><dt>Lot ref</dt><dd><HashText value={batch.lotRef} compact /></dd></div>
                  </dl>
                  {snapshotPoints.length > 1 && <div className="mkt-lot-trend">
                    <span>{batch.crop} 30d</span>
                    <Sparkline values={snapshotPoints.map((point) => point.price)} width={92} height={24} tone="var(--action)" label={`${batch.crop} 30 day market price trend`} />
                    <em data-dir={change >= 0 ? "up" : "down"}>{percent(change)}</em>
                  </div>}
                  <div className="mkt-lot-actions">
                    <button type="button" className="secondary sc-btn" onClick={() => onQuickView(listing)}><Eye size={15} aria-hidden="true" />Quick view</button>
                    {canReserve(listing) ? <button type="button" className="primary sc-btn" disabled={busy} onClick={() => onReserve(listing)}>Reserve lot</button>
                      : <span className="mkt-lot-note">{same(listing.seller, walletAddress) ? "Your listing" : listing.status === "ACTIVE" ? "Verified buyer wallet needed" : `Listing ${listing.status.toLowerCase()}`}</span>}
                  </div>
                </div>
              </article>;
            })}
          </div>}
    </section>
  </>;
}

function MyLots({ lots, roles, busy, onRegister, onList, onDelist }: {
  lots: CommodityBatch[]; roles: Role[]; busy: boolean;
  onRegister: (event: FormEvent<HTMLFormElement>) => void;
  onList: (lot: CommodityBatch, event: FormEvent<HTMLFormElement>) => void;
  onDelist: (lot: CommodityBatch, listing: ListingRow) => void;
}) {
  const farmer = roles.includes("FARMER") || roles.includes("ADMIN");
  return <>
    <section className="sc-panel">
      <h2><PackageSearch size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Register a whole lot</h2>
      {farmer ? <>
        <p className="sc-muted">Registration is a wallet transaction on the local chain. Quantities are whole kilograms and grades are 1-5. An inspector must verify the lot before it can be listed.</p>
        <form className="sc-form" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(11rem, 1fr))" }} onSubmit={onRegister}>
          <label>Batch code<input name="batchCode" required minLength={3} maxLength={60} placeholder="WHEAT-G2-001" /></label>
          <label>Crop<select name="crop" defaultValue="WHEAT">{CROPS.map((crop) => <option key={crop}>{crop}</option>)}</select></label>
          <label>Quantity (whole kg)<input name="quantityKg" type="number" min="1" step="1" required placeholder="1200" /></label>
          <label>Grade<select name="grade" defaultValue="2">{[1, 2, 3, 4, 5].map((grade) => <option key={grade}>{grade}</option>)}</select></label>
          <label>Location<input name="location" required minLength={2} maxLength={120} placeholder="Lahore depot" /></label>
          <button className="primary sc-btn" disabled={busy}>Register lot on chain</button>
        </form>
      </> : <p className="sc-empty">Only a wallet verified with the Farmer role on chain can register a lot. Check your roles in the Participant roles tab or switch wallets on the Wallet page.</p>}
    </section>

    <section className="sc-panel" aria-label="My registered lots">
      <h2>My lots <span className="sc-muted" style={{ fontWeight: 400 }}>({lots.length})</span></h2>
      {!lots.length ? <p className="sc-empty">No lots registered by this wallet yet.</p> :
        <div className="sc-accordion" role="list">{lots.map((lot, index) => {
          const active = lot.listings?.find((item) => item.status === "ACTIVE");
          const reserved = lot.listings?.find((item) => item.status === "RESERVED");
          return <article className="sc-lot mkt-mini-lot" role="listitem" key={lot.id} style={delay(index)}>
            <div className="mkt-mini-head">
              <div className="mkt-mini-thumb"><SafeImage src={cropImage(lot.crop)} alt={`${lot.crop} lot stored at ${lot.location}`} width={160} height={160} /></div>
              <div>
                <h3>{lot.crop} <span className="sc-muted">Grade {lot.grade}</span> <LotPill lot={lot} listing={active ?? reserved} /></h3>
                <p className="sc-muted">{lot.quantityKg.toLocaleString()} kg | {lot.location} | batch <span className="sc-mono">{lot.batchCode}</span></p>
                <p className="sc-muted">Lot <HashText value={lot.lotRef} compact /></p>
                {lot.certificateHash && <p className="sc-muted">Certificate <HashText value={lot.certificateHash} compact /></p>}
              </div>
              {active && <div className="sc-lot-price"><strong>{active.pricePerKg.toLocaleString()}</strong><small>tokens / kg</small></div>}
            </div>
            {lot.verified && !reserved && !lot.listings?.some((item) => item.status === "SOLD") && farmer && <div className="sc-lot-actions">
              <form className="sc-form sc-inline-form" onSubmit={(event) => onList(lot, event)}>
                <label>Price per kg (integer tokens)<input name="pricePerKg" type="number" min="1" step="1" required defaultValue={active?.pricePerKg ?? ""} /></label>
                <button className="primary sc-btn" disabled={busy}>{active ? "Update listing" : "List lot on chain"}</button>
              </form>
              {active && <button className="secondary sc-btn" disabled={busy} onClick={() => onDelist(lot, active)}>Delist</button>}
            </div>}
            {reserved && <p className="sc-note">Reserved for <span className="sc-mono">{reserved.reservedBy}</span>. It cannot be listed again until the reservation is released or sold.</p>}
            {!lot.verified && <p className="sc-note" data-tone="warn">Waiting for an authorized inspector to verify this lot and anchor its certificate hash.</p>}
          </article>;
        })}</div>}
    </section>
  </>;
}

function InspectionQueue({ pending, roles, busy, onVerify }: {
  pending: CommodityBatch[]; roles: Role[]; busy: boolean; onVerify: (lot: CommodityBatch, event: FormEvent<HTMLFormElement>) => void;
}) {
  if (!roles.includes("INSPECTOR")) {
    return <section className="sc-panel"><h2>Inspector queue</h2>
      <p className="sc-empty">Only a wallet verified with the Inspector role on chain can verify lots for direct sale. Ask the registry admin to grant the role on the Participant roles tab.</p></section>;
  }
  return <section className="sc-panel" aria-label="Lots awaiting verification">
    <h2><ClipboardCheck size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Lots awaiting inspection <span className="sc-muted" style={{ fontWeight: 400 }}>({pending.length})</span></h2>
    {!pending.length ? <p className="sc-empty">No unverified lots are waiting right now.</p> :
      <div className="sc-accordion" role="list">{pending.map((lot, index) => <article className="sc-lot mkt-mini-lot" role="listitem" key={lot.id} style={delay(index)}>
        <div className="mkt-mini-head">
          <div className="mkt-mini-thumb"><SafeImage src={cropImage(lot.crop)} alt={`${lot.crop} lot awaiting inspection at ${lot.location}`} width={160} height={160} /></div>
          <div>
            <h3>{lot.crop} <span className="sc-muted">Grade {lot.grade}</span></h3>
            <p className="sc-muted">{lot.quantityKg.toLocaleString()} kg | {lot.location} | batch <span className="sc-mono">{lot.batchCode}</span></p>
            <p className="sc-muted">Seller <span className="sc-mono" title={lot.seller}>{short(lot.seller)}</span> | lot <HashText value={lot.lotRef} compact /></p>
          </div>
        </div>
        <form className="sc-form sc-inline-form" onSubmit={(event) => onVerify(lot, event)}>
          <label>Quality certificate hash (bytes32)<input name="certificateHash" required defaultValue={id("certificate/" + lot.lotRef)} pattern="0x[0-9a-fA-F]{64}" /></label>
          <button className="primary sc-btn" disabled={busy}>Verify lot on chain</button>
        </form>
      </article>)}</div>}
  </section>;
}

function Participants({ roles, lookup, onLookup, onGrant, onRevoke, busy }: {
  roles: Role[]; lookup: { wallet: string; roles: string[] } | undefined;
  onLookup: (event: FormEvent<HTMLFormElement>) => void;
  onGrant: (wallet: string, role: Role) => void; onRevoke: (wallet: string, role: Role) => void; busy: boolean;
}) {
  const admin = roles.includes("ADMIN");
  return <section className="sc-panel" aria-label="Participant registry">
    <h2><ShieldCheck size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Participant roles</h2>
    <p className="sc-muted">The registry is the on-chain source of truth. Only the registry admin can grant or revoke roles; every change is a signed transaction and is written to the audit log after confirmation.</p>
    <form className="sc-form sc-inline-form" onSubmit={onLookup}>
      <label>Wallet address<input name="wallet" required pattern="0x[0-9a-fA-F]{40}" placeholder="0x..." /></label>
      <button className="secondary sc-btn" disabled={busy}>Check roles</button>
    </form>
    {lookup && <div className="sc-lookup" aria-live="polite">
      <p>Wallet <span className="sc-mono">{lookup.wallet}</span></p>
      <p>{lookup.roles.length ? lookup.roles.map((role) => <span className="sc-pill" data-tone={role === "ADMIN" ? "info" : "ok"} key={role} style={{ marginRight: ".35rem" }}>{role}</span>) : <span className="sc-empty">No verified roles on chain.</span>}</p>
      {admin ? <div className="sc-form" style={{ marginTop: ".75rem" }}>
        <table className="sc-table sc-role-table"><thead><tr><th>Role</th><th>Status</th><th>Action</th></tr></thead><tbody>
          {ROLES.map((role) => {
            const has = lookup.roles.includes(role);
            return <tr key={role}><td><strong>{role}</strong></td>
              <td><span className="sc-pill" data-tone={has ? "ok" : "idle"}>{has ? "Verified" : "Not granted"}</span></td>
              <td>{has ? <button type="button" className="secondary sc-btn" disabled={busy} onClick={() => onRevoke(lookup.wallet, role)}>Revoke</button>
                : <button type="button" className="primary sc-btn" disabled={busy} onClick={() => onGrant(lookup.wallet, role)}>Grant</button>}</td></tr>;
          })}
        </tbody></table>
      </div> : <p className="sc-note" data-tone="warn">Your wallet is not the registry admin, so these roles are read-only here.</p>}
    </div>}
  </section>;
}

/* ---------- marketplace console ---------- */

function Console({ initialTab }: { initialTab: Tab }) {
  const wallet = useOwnWallet();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [roles, setRoles] = useState<Role[]>([]);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState<ListingPage>({ total: 0, page: 1, pageSize: 12, items: [] });
  const [listingsLoading, setListingsLoading] = useState(true);
  const [listingsError, setListingsError] = useState("");
  const [lots, setLots] = useState<CommodityBatch[]>([]);
  const [pendingLots, setPendingLots] = useState<CommodityBatch[]>([]);
  const [lookup, setLookup] = useState<{ wallet: string; roles: string[] }>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const [chartCrop, setChartCrop] = useState("WHEAT");
  const [chartMarket, setChartMarket] = useState("Karachi");
  const [chartDays, setChartDays] = useState("90");
  const [history, setHistory] = useState<PriceHistory>();
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState("");
  const [trends, setTrends] = useState<Partial<Record<string, PricePoint[]>>>({});
  const [quick, setQuick] = useState<ListingRow>();

  const loadMe = useCallback(async () => {
    try {
      const result = await api<{ wallet: string; roles: Role[] }>("/participants/me");
      setRoles(result.roles);
    } catch (failure) { setError(explainMarketplace(failure)); }
  }, []);
  const loadListings = useCallback(async (activeFilters: Filters = EMPTY_FILTERS) => {
    setListingsLoading(true);
    setListingsError("");
    const params = new URLSearchParams(Object.entries(activeFilters).filter(([, value]) => value !== "") as [string, string][]);
    try {
      setPage(await api<ListingPage>("/marketplace/listings?" + params.toString()));
    } catch (failure) { setListingsError(explainMarketplace(failure)); }
    finally { setListingsLoading(false); }
  }, []);
  const loadLots = useCallback(async () => {
    try { setLots(await api<CommodityBatch[]>("/marketplace/lots/mine")); }
    catch (failure) { setError(explainMarketplace(failure)); }
  }, []);
  const loadPending = useCallback(async () => {
    try { setPendingLots(await api<CommodityBatch[]>("/marketplace/lots/pending")); }
    catch (failure) { setError(explainMarketplace(failure)); }
  }, []);

  useEffect(() => { void loadMe(); }, [loadMe]);
  useEffect(() => { void loadListings(EMPTY_FILTERS); }, [loadListings]);
  useEffect(() => { void loadLots(); }, [loadLots]);
  useEffect(() => { if (roles.includes("INSPECTOR") || roles.includes("ADMIN")) void loadPending(); }, [roles, loadPending]);

  useEffect(() => {
    let active = true;
    if (!wallet.unlocked) return;
    setChartLoading(true); setChartError("");
    const params = new URLSearchParams({ crop: chartCrop, market: chartMarket, days: chartDays });
    api<PriceHistory>("/prices/history?" + params.toString(), { auth: false })
      .then((result) => { if (active) setHistory(result); })
      .catch((failure) => { if (active) { setHistory(undefined); setChartError(explainMarketplace(failure)); } })
      .finally(() => { if (active) setChartLoading(false); });
    return () => { active = false; };
  }, [chartCrop, chartMarket, chartDays, wallet.unlocked]);

  useEffect(() => {
    let active = true;
    if (!wallet.unlocked) return;
    void Promise.all(CROPS.map(async (crop) => {
      try {
        const result = await api<PriceHistory>(`/prices/history?${new URLSearchParams({ crop, market: chartMarket, days: "30" }).toString()}`, { auth: false });
        return [crop, result.points] as const;
      } catch { return [crop, [] as PricePoint[]] as const; }
    })).then((entries) => { if (active) setTrends(Object.fromEntries(entries.filter(([, points]) => points.length))); });
    return () => { active = false; };
  }, [chartMarket, wallet.unlocked]);

  const snapshots = useMemo(() => {
    const result: Partial<Record<string, Snapshot>> = {};
    for (const crop of CROPS) {
      const points = trends[crop];
      if (!points?.length) continue;
      const latest = points[points.length - 1].price;
      const previous = points[points.length - 2]?.price ?? latest;
      result[crop] = { points, latest, change: previous ? ((latest - previous) / previous) * 100 : 0 };
    }
    return result;
  }, [trends]);

  const tickerItems: TickerItem[] = useMemo(() => CROPS.flatMap((crop) => {
    const snapshot = snapshots[crop];
    return snapshot ? [{ crop, market: chartMarket, price: snapshot.latest, change: snapshot.change, image: cropImage(crop) }] : [];
  }), [snapshots, chartMarket]);

  async function refresh() {
    await Promise.all([loadMe(), loadListings(filters), loadLots(), roles.includes("INSPECTOR") || roles.includes("ADMIN") ? loadPending() : Promise.resolve()]);
    setLastUpdated(new Date());
  }
  const ask = (title: string, text: string, run: () => Promise<void>) => setPending({ title, text, run });
  async function act(run: () => Promise<void>) {
    setBusy(true); setNotice(""); setError("");
    try { await run(); await refresh(); }
    catch (failure) { setError(explainMarketplace(failure)); }
    finally { setBusy(false); }
  }
  const signed = (run: (signer: Parameters<Parameters<typeof sendMarketplace>[0]>[0]) => Promise<{ hash: string; wait: () => Promise<unknown> }>) => sendMarketplace(run, setNotice);

  function reserve(listing: ListingRow) {
    if (!listing.batch) return;
    ask("Reserve this lot", `Reserve the whole ${listing.batch.crop} lot (${listing.batch.quantityKg.toLocaleString()} kg) at ${listing.pricePerKg} tokens/kg. The reservation is atomic on chain: once confirmed no other buyer can reserve it.`,
      () => act(async () => {
        const lotRef = listing.batch!.lotRef;
        const hash = await signed(async (signer) => (await marketContracts(signer)).marketplace.reserveFixedPrice(lotRef));
        await api(`/marketplace/listings/${listing.id}/reserve`, { method: "POST", body: { transactionHash: hash } });
        setNotice("Lot reserved. Fund the escrow to complete the purchase.");
      }));
  }
  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), reset = event.currentTarget;
    const batchCode = field(form, "batchCode"), crop = field(form, "crop");
    const quantityKg = Number(field(form, "quantityKg")), grade = Number(field(form, "grade")), location = field(form, "location");
    const lotRef = id("agrotrust-lot/" + batchCode);
    ask("Register lot", `Register ${quantityKg.toLocaleString()} kg of ${crop} (grade ${grade}) at ${location} on chain under batch ${batchCode}. Your wallet signs and pays gas with test ETH.`,
      () => act(async () => {
        const hash = await signed(async (signer) => (await marketContracts(signer)).marketplace.registerLot(lotRef, id(crop), quantityKg, grade));
        await api("/marketplace/lots", { method: "POST", body: { lotRef, batchCode, crop, quantityKg, grade, location, transactionHash: hash } });
        reset.reset();
        setNotice("Lot registered. An inspector can verify it next.");
      }));
  }
  function listLot(lot: CommodityBatch, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const pricePerKg = Number(field(form, "pricePerKg"));
    ask("List lot", `List this ${lot.crop} lot at ${pricePerKg} tokens per kg. The lot was already verified by an inspector.`, () => act(async () => {
      const hash = await signed(async (signer) => (await marketContracts(signer)).marketplace.listLot(lot.lotRef, pricePerKg));
      await api("/marketplace/listings", { method: "POST", body: { lotId: lot.id, pricePerKg, transactionHash: hash } });
      setNotice("Lot listed on the direct marketplace.");
    }));
  }
  function delist(lot: CommodityBatch, listing: ListingRow) {
    ask("Delist lot", "Delisting returns the lot to the verified, unlisted state. Buyers will no longer see it in the catalogue.", () => act(async () => {
      const hash = await signed(async (signer) => (await marketContracts(signer)).marketplace.delistLot(lot.lotRef));
      await api(`/marketplace/listings/${listing.id}/cancel`, { method: "POST", body: { transactionHash: hash } });
      setNotice("Listing removed from the catalogue.");
    }));
  }
  function verify(lot: CommodityBatch, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const certificateHash = field(form, "certificateHash").toLowerCase();
    ask("Verify lot", `Attach certificate ${short(certificateHash)} to this lot. The lot becomes eligible for listing once confirmed.`, () => act(async () => {
      const hash = await signed(async (signer) => (await marketContracts(signer)).marketplace.verifyLot(lot.lotRef, certificateHash));
      await api(`/marketplace/lots/${lot.id}/verify`, { method: "POST", body: { certificateHash, transactionHash: hash } });
      setNotice("Lot verified on chain.");
    }));
  }
  async function lookupRoles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const walletAddress = field(new FormData(event.currentTarget), "wallet");
    setBusy(true); setNotice(""); setError("");
    try { setLookup(await api<{ wallet: string; roles: string[] }>(`/participants/${walletAddress}`)); }
    catch (failure) { setError(explainMarketplace(failure)); }
    finally { setBusy(false); }
  }
  function changeRole(walletAddress: string, role: Role, grant: boolean) {
    ask(grant ? "Grant participant role" : "Revoke participant role",
      `${grant ? "Grant" : "Revoke"} the ${role} role for ${walletAddress}. Only the registry admin can do this and the change is recorded in the audit log after confirmation.`,
      () => act(async () => {
        const hash = await signed(async (signer) => {
          const { registry } = await marketContracts(signer);
          const roleHash = await registry[role + "_ROLE"]();
          return grant ? registry.verifyParticipant(walletAddress, roleHash) : registry.revokeParticipant(walletAddress, roleHash);
        });
        await api("/participants/roles/sync", { method: "POST", body: { transactionHash: hash } });
        setLookup(await api<{ wallet: string; roles: string[] }>(`/participants/${walletAddress}`));
        setNotice(`Role ${role} ${grant ? "granted" : "revoked"} for ${short(walletAddress)}.`);
      }));
  }

  function pickCrop(crop: string, options: { toCatalogue?: boolean; scroll?: boolean } = {}) {
    const next = { ...filters, crop };
    setFilters(next);
    if (crop) setChartCrop(crop);
    if (options.toCatalogue) setTab("catalogue");
    void loadListings(next);
    if (options.scroll) requestAnimationFrame(() => document.getElementById("direct-catalogue")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const canReserve = (listing: ListingRow) => roles.includes("BUYER") && !!listing.batch && !same(listing.seller, wallet.address) && listing.status === "ACTIVE";
  const verifiedLots = lots.filter((lot) => lot.verified).length;
  const quickSnapshot = quick?.batch ? snapshots[cropName(quick.batch.crop)] : undefined;
  const explore = (crop: string) => pickCrop(crop, { toCatalogue: true, scroll: true });
  const toggleCrop = (crop: string) => pickCrop(filters.crop === crop ? "" : crop);

  return <div className="mkt-page">
    <section className="mkt-hero" aria-labelledby="mkt-hero-title">
      <div className="mkt-hero-copy">
        <span className="mkt-hero-eyebrow"><span className="mkt-live-dot" aria-hidden="true" />{listingsLoading ? "Syncing direct marketplace" : "Live direct marketplace"}</span>
        <h2 id="mkt-hero-title">Verified harvest lots, <em>priced by the kilo.</em></h2>
        <p className="mkt-hero-lead">Browse inspector-verified grain stock, follow live crop prices and reserve whole lots at a fixed on-chain price.</p>
        <div className="mkt-hero-stats">
          <div className="mkt-hero-stat"><small>Active listings</small><strong>{page.total.toLocaleString()}</strong></div>
          <div className="mkt-hero-stat"><small>My lots</small><strong>{lots.length.toLocaleString()}</strong></div>
          <div className="mkt-hero-stat"><small>Awaiting inspection</small><strong>{pendingLots.length.toLocaleString()}</strong></div>
        </div>
        <div className="mkt-hero-actions">
          <button type="button" className="mkt-hero-btn is-primary" onClick={() => { setTab("catalogue"); requestAnimationFrame(() => document.getElementById("direct-catalogue")?.scrollIntoView({ behavior: "smooth", block: "start" })); }}>Browse catalogue</button>
          <button type="button" className="mkt-hero-btn" onClick={() => { setTab("lots"); requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" })); }}>Register or list a lot</button>
        </div>
        <div className="mkt-hero-roles">
          <span>Your roles</span>
          {roles.length ? roles.map((role) => <span className="sc-pill" data-tone={role === "ADMIN" ? "info" : "ok"} key={role}>{role}</span>)
            : <span className="sc-pill" data-tone="idle">No verified roles</span>}
          {lastUpdated && <span className="mkt-hero-updated"><SyncRing stamp={lastUpdated} seconds={8} />Updated {lastUpdated.toLocaleTimeString()}</span>}
        </div>
      </div>
      <CropShowcase trends={snapshots} onExplore={explore} />
    </section>

    <MarketTicker items={tickerItems} onPick={toggleCrop} />

    <div className="sc-tabs" role="tablist" aria-label="Direct marketplace views">
      {tabs.map(({ key, label, icon: Icon }) => <button key={key} role="tab" aria-selected={tab === key} aria-pressed={tab === key}
        onClick={() => setTab(key)}><Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}

    <Kpis ready={!listingsLoading} items={[{ label: "Active listings", value: page.total }, { label: "My lots", value: lots.length },
      { label: "My verified lots", value: verifiedLots }, { label: "Awaiting inspection", value: pendingLots.length }]} />

    {tab === "catalogue" && <>
      <div className="mkt-dashboard">
        <PricePulseCard crop={chartCrop} market={chartMarket} days={chartDays} onCrop={setChartCrop} onMarket={setChartMarket} onDays={setChartDays}
          history={history} loading={chartLoading} error={chartError} />
        <CropMixCard listings={page.items} total={page.total} activeCrop={filters.crop} onPick={toggleCrop} />
      </div>
      <Catalogue listings={page.items} total={page.total} filters={filters} setFilters={setFilters} trends={trends}
        onSearch={() => void loadListings(filters)} onClear={() => { setFilters(EMPTY_FILTERS); void loadListings(EMPTY_FILTERS); }}
        onQuickCrop={(crop) => pickCrop(crop)} onQuickView={setQuick}
        loading={listingsLoading} error={listingsError} canReserve={canReserve} onReserve={reserve} busy={busy} walletAddress={wallet.address} />
    </>}
    {tab === "lots" && <MyLots lots={lots} roles={roles} busy={busy} onRegister={register} onList={listLot} onDelist={delist} />}
    {tab === "inspection" && <InspectionQueue pending={pendingLots} roles={roles} busy={busy} onVerify={verify} />}
    {tab === "roles" && <Participants roles={roles} lookup={lookup} onLookup={lookupRoles} busy={busy}
      onGrant={(address, role) => changeRole(address, role, true)} onRevoke={(address, role) => changeRole(address, role, false)} />}

    {quick && <QuickView listing={quick} trend={quickSnapshot} canReserve={canReserve} busy={busy} walletAddress={wallet.address}
      onClose={() => setQuick(undefined)} onReserve={reserve} />}
    {pending && <ConfirmAction title={pending.title} confirmLabel="Confirm" cancel={() => setPending(undefined)}
      confirm={() => { const run = pending.run; setPending(undefined); void run(); }}>{pending.text}</ConfirmAction>}
    <Notice message={notice} clear={() => setNotice("")} />
  </div>;
}

/* Wallet gate with crop photography so the first (locked) visit already feels like the marketplace. */
function MarketGate() {
  return <div className="mkt-gate">
    <section className="mkt-gate-visual" aria-labelledby="mkt-gate-title">
      <div className="mkt-gate-collage" aria-hidden="true">
        <SafeImage src="/harvest/wheat.webp" alt="" width={720} height={720} loading="eager" />
        <SafeImage src="/harvest/rice.webp" alt="" width={480} height={480} loading="eager" />
        <SafeImage src="/harvest/maize.webp" alt="" width={480} height={480} loading="eager" />
      </div>
      <span className="mkt-hero-eyebrow"><span className="mkt-live-dot" aria-hidden="true" />Self-custody direct market</span>
      <h2 id="mkt-gate-title">Your keys unlock the <em>verified grain market.</em></h2>
      <p>Inspect inspector-verified wheat, rice and maize lots, follow live price history and reserve whole lots at a fixed on-chain price. Your wallet is created and kept right in this browser.</p>
      <ul className="mkt-gate-points">
        <li><ShieldCheck size={16} aria-hidden="true" />Every lot is verified by an on-chain inspector before it can be listed.</li>
        <li><Leaf size={16} aria-hidden="true" />Whole lots only, priced per kilogram, settled with the marketplace test tokens.</li>
        <li><PackageSearch size={16} aria-hidden="true" />Farmers register and list lots; buyers reserve with one signed transaction.</li>
      </ul>
    </section>
    <div className="mkt-gate-panel">
      <section className="sc-panel mkt-gate-intro">
        <h2>Unlock your wallet to continue</h2>
        <p>Direct marketplace actions are signed by your AgroTrust wallet identity. Create a wallet below or unlock the one already saved in this browser; no extension is needed.</p>
      </section>
      <WalletPanel />
    </div>
  </div>;
}

export function DirectMarket({ initialTab = "catalogue" as Tab }: { initialTab?: Tab }) {
  const wallet = useOwnWallet();
  return <ScPage>{wallet.unlocked ? <Console initialTab={initialTab} /> : <MarketGate />}</ScPage>;
}
