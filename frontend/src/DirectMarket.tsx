import { useCallback, useEffect, useState, type FormEvent } from "react";
import { id } from "ethers";
import { ClipboardCheck, Leaf, PackageSearch, ShieldCheck } from "lucide-react";
import { ConfirmAction } from "./ConfirmAction";
import { useOwnWallet } from "./agroWallet";
import { Hero, HashText, Kpis, Notice, ScPage, SyncRing, WalletGate, delay } from "./SupplyUI";
import { api, same, short } from "./supply";
import {
  CROPS, ROLES, explainMarketplace, marketContracts, sendMarketplace,
  type CommodityBatch, type ListingPage, type ListingRow, type Role,
} from "./marketplace";
import "./marketplace.css";

type Tab = "catalogue" | "lots" | "inspection" | "roles";
type Pending = { title: string; text: string; run: () => Promise<void> };
type Filters = { crop: string; grade: string; location: string; minPrice: string; maxPrice: string };
const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const EMPTY_FILTERS: Filters = { crop: "", grade: "", location: "", minPrice: "", maxPrice: "" };

const tabs: { key: Tab; label: string; icon: typeof Leaf }[] = [
  { key: "catalogue", label: "Catalogue", icon: Leaf },
  { key: "lots", label: "My lots", icon: PackageSearch },
  { key: "inspection", label: "Inspector queue", icon: ClipboardCheck },
  { key: "roles", label: "Participant roles", icon: ShieldCheck },
];

function LotPill({ lot, listing }: { lot: CommodityBatch; listing?: ListingRow }) {
  const sold = lot.listings?.some((item) => item.status === "SOLD");
  if (!lot.verified) return <span className="sc-pill" data-tone="warn">Awaiting inspection</span>;
  if (listing?.status === "RESERVED") return <span className="sc-pill" data-tone="warn" data-live="true">Reserved</span>;
  if (listing?.status === "ACTIVE") return <span className="sc-pill" data-tone="ok">Listed</span>;
  if (sold) return <span className="sc-pill" data-tone="idle">Sold</span>;
  return <span className="sc-pill" data-tone="info">Verified, not listed</span>;
}

function Catalogue({ listings, total, filters, setFilters, onSearch, onClear, loading, error, canReserve, onReserve, busy, walletAddress }: {
  listings: ListingRow[]; total: number; filters: Filters; setFilters: (next: Filters) => void;
  onSearch: () => void; onClear: () => void; loading: boolean; error: string;
  canReserve: (listing: ListingRow) => boolean; onReserve: (listing: ListingRow) => void; busy: boolean; walletAddress: string;
}) {
  return <>
    <section className="sc-panel">
      <h2><Leaf size={18} aria-hidden="true" style={{ display: "inline", marginRight: ".4rem" }} />Browse verified lots</h2>
      <form className="sc-form" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}
        onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
        <label>Crop<select value={filters.crop} onChange={(event) => setFilters({ ...filters, crop: event.target.value })}>
          <option value="">All crops</option>{CROPS.map((crop) => <option key={crop} value={crop}>{crop}</option>)}</select></label>
        <label>Grade<select value={filters.grade} onChange={(event) => setFilters({ ...filters, grade: event.target.value })}>
          <option value="">Any grade</option>{[1, 2, 3, 4, 5].map((grade) => <option key={grade} value={grade}>{grade}</option>)}</select></label>
        <label>Location<input value={filters.location} maxLength={120} placeholder="e.g. Lahore" onChange={(event) => setFilters({ ...filters, location: event.target.value })} /></label>
        <label>Min price / kg<input type="number" min="0" step="1" value={filters.minPrice} onChange={(event) => setFilters({ ...filters, minPrice: event.target.value })} /></label>
        <label>Max price / kg<input type="number" min="0" step="1" value={filters.maxPrice} onChange={(event) => setFilters({ ...filters, maxPrice: event.target.value })} /></label>
        <div className="sc-actions" style={{ alignItems: "end" }}>
          <button className="primary sc-btn" disabled={loading}>{loading ? "Searching..." : "Search lots"}</button>
          <button type="button" className="secondary" onClick={onClear}>Clear</button>
        </div>
      </form>
      {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}
    </section>

    <section className="sc-panel" aria-label="Available listings">
      <header className="sc-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2>Available lots <span className="sc-muted" style={{ fontWeight: 400 }}>({total})</span></h2>
        <span className="sc-muted">Whole lots only | prices are integer token units per kg</span>
      </header>
      {loading ? <div className="skeleton" role="status" aria-label="Loading listings" /> :
        !listings.length ? <p className="sc-empty">No lots match these filters. Try widening the price range or clearing the search.</p> :
          <div className="sc-accordion" role="list">
            {listings.map((listing, index) => {
              const batch = listing.batch;
              if (!batch) return null;
              return <article className="sc-lot" role="listitem" key={listing.id} style={delay(index)}>
                <div className="sc-lot-head">
                  <div>
                    <h3>{batch.crop} <span className="sc-muted">Grade {batch.grade}</span></h3>
                    <p className="sc-muted">{batch.quantityKg.toLocaleString()} kg | {batch.location} | batch <span className="sc-mono">{batch.batchCode}</span></p>
                    <p className="sc-muted">Seller <span className="sc-mono" title={batch.seller}>{short(batch.seller)}</span> | lot <HashText value={batch.lotRef} compact /></p>
                  </div>
                  <div className="sc-lot-price">
                    <strong>{listing.pricePerKg.toLocaleString()}</strong><small>tokens / kg</small>
                    <span className="sc-muted">Total { (listing.pricePerKg * batch.quantityKg).toLocaleString() } tokens</span>
                  </div>
                </div>
                <div className="sc-actions" style={{ justifyContent: "flex-end", alignItems: "center" }}>
                  {batch.verified && <span className="sc-pill" data-tone="ok">Inspector verified</span>}
                  <span className="sc-pill" data-tone={listing.status === "ACTIVE" ? "ok" : "warn"}>{listing.status}</span>
                  {canReserve(listing) ? <button className="primary sc-btn" disabled={busy} onClick={() => onReserve(listing)}>Reserve lot</button>
                    : <span className="sc-muted">{same(listing.seller, walletAddress) ? "Your listing" : "A verified buyer wallet is needed to reserve"}</span>}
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
          return <article className="sc-lot" role="listitem" key={lot.id} style={delay(index)}>
            <div className="sc-lot-head">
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
      <div className="sc-accordion" role="list">{pending.map((lot, index) => <article className="sc-lot" role="listitem" key={lot.id} style={delay(index)}>
        <div className="sc-lot-head">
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
              <td>{has ? <button className="secondary sc-btn" disabled={busy} onClick={() => onRevoke(lookup.wallet, role)}>Revoke</button>
                : <button className="primary sc-btn" disabled={busy} onClick={() => onGrant(lookup.wallet, role)}>Grant</button>}</td></tr>;
          })}
        </tbody></table>
      </div> : <p className="sc-note" data-tone="warn">Your wallet is not the registry admin, so these roles are read-only here.</p>}
    </div>}
  </section>;
}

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
    const wallet = field(new FormData(event.currentTarget), "wallet");
    setBusy(true); setNotice(""); setError("");
    try { setLookup(await api<{ wallet: string; roles: string[] }>(`/participants/${wallet}`)); }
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

  const canReserve = (listing: ListingRow) => roles.includes("BUYER") && !!listing.batch && !same(listing.seller, wallet.address) && listing.status === "ACTIVE";
  const activeListings = page.total;
  const verifiedLots = lots.filter((lot) => lot.verified).length;

  return <>
    <Hero kicker={listingsLoading ? "Syncing marketplace" : "Live direct marketplace"} title="Direct lot exchange" tone={error || listingsError ? "bad" : "ok"}>
      <div className="sc-form" style={{ justifyItems: "end", gap: ".35rem" }}>
        <span className="sc-pill" data-tone={roles.length ? "ok" : "idle"}>{roles.length ? roles.join(" | ") : "No verified roles"}</span>
        {lastUpdated && <small className="sc-muted sc-mono"><SyncRing stamp={lastUpdated} seconds={8} /> Updated {lastUpdated.toLocaleTimeString()}</small>}
      </div>
    </Hero>
    <Kpis items={[{ label: "Active listings", value: activeListings }, { label: "My lots", value: lots.length },
      { label: "My verified lots", value: verifiedLots }, { label: "Awaiting inspection", value: pendingLots.length }]} ready={!listingsLoading} />
    <div className="sc-tabs" role="tablist" aria-label="Direct marketplace views">
      {tabs.map(({ key, label, icon: Icon }) => <button key={key} role="tab" aria-selected={tab === key} aria-pressed={tab === key}
        onClick={() => setTab(key)}><Icon size={15} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: ".3rem" }} />{label}</button>)}
    </div>
    {error && <p className="sc-note" data-tone="bad" role="alert">{error}</p>}

    {tab === "catalogue" && <Catalogue listings={page.items} total={page.total} filters={filters} setFilters={setFilters}
      onSearch={() => void loadListings(filters)} onClear={() => { setFilters(EMPTY_FILTERS); void loadListings(EMPTY_FILTERS); }}
      loading={listingsLoading} error={listingsError} canReserve={canReserve} onReserve={reserve} busy={busy} walletAddress={wallet.address} />}
    {tab === "lots" && <MyLots lots={lots} roles={roles} busy={busy} onRegister={register} onList={listLot} onDelist={delist} />}
    {tab === "inspection" && <InspectionQueue pending={pendingLots} roles={roles} busy={busy} onVerify={verify} />}
    {tab === "roles" && <Participants roles={roles} lookup={lookup} onLookup={lookupRoles} busy={busy}
      onGrant={(address, role) => changeRole(address, role, true)} onRevoke={(address, role) => changeRole(address, role, false)} />}

    {pending && <ConfirmAction title={pending.title} confirmLabel="Confirm" cancel={() => setPending(undefined)}
      confirm={() => { const run = pending.run; setPending(undefined); void run(); }}>{pending.text}</ConfirmAction>}
    <Notice message={notice} clear={() => setNotice("")} />
  </>;
}

export function DirectMarket({ initialTab = "catalogue" as Tab }: { initialTab?: Tab }) {
  return <ScPage><WalletGate reason="Direct marketplace actions are signed by your AgroTrust wallet identity. Create or unlock your wallet; no browser extension is needed.">
    <Console initialTab={initialTab} />
  </WalletGate></ScPage>;
}
