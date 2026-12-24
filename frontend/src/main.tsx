import "./trace";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/dm-sans";
import "@fontsource/ibm-plex-mono/latin-400.css";
import { Brand, Landing } from "./Landing";
import { lazy, Suspense, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { Activity, ArrowUpRight, BadgeCheck, ChartNoAxesCombined, ChevronRight, ClipboardCheck, FlaskConical, Gavel, Handshake, Leaf, Menu, PackageSearch, QrCode, Truck, Wallet, Warehouse as WarehouseIcon, X } from "lucide-react";
import { useOwnWallet } from "./agroWallet";
import { signer, wallet } from "./chain";
import { WalletPicker } from "./WalletPicker";
import { useWalletSelection } from "./wallets";
import "./style.css";
import "./supply-fx.css";
import "./workspace-motion.css";
import "./market-live.css";
import { LiveTrace } from "./LiveTrace";
import { Dashboard, SectionStrip } from "./Dashboard";

const Auctions = lazy(() => import("./Auctions").then((module) => ({ default: module.Auctions })));
const Workspace = lazy(() => import("./Workspace").then((module) => ({ default: module.Workspace })));
const QualityUpload = lazy(() => import("./QualityUpload").then((module) => ({ default: module.QualityUpload })));
const Payments = lazy(() => import("./Payments").then((module) => ({ default: module.Payments })));
const Disputes = lazy(() => import("./Disputes").then((module) => ({ default: module.Disputes })));
const InvoicePage = lazy(() => import("./Invoice").then((module) => ({ default: module.InvoicePage })));
const RiskDashboard = lazy(() => import("./RiskDashboard").then((module) => ({ default: module.RiskDashboard })));
const ModelEvaluation = lazy(() => import("./ModelEvaluation").then((module) => ({ default: module.ModelEvaluation })));
const WarehousePage = lazy(() => import("./Warehouse").then((module) => ({ default: module.Warehouse })));
const ShipmentsPage = lazy(() => import("./Shipments").then((module) => ({ default: module.Shipments })));
const PassportPage = lazy(() => import("./Passport").then((module) => ({ default: module.Passport })));
const WalletRoute = lazy(() => import("./SupplyUI").then((module) => ({ default: module.WalletPage })));
const DirectMarketPage = lazy(() => import("./DirectMarket").then((module) => ({ default: module.DirectMarket })));
const PriceBoardPage = lazy(() => import("./PriceBoard").then((module) => ({ default: module.PriceBoard })));

const navigation = [
  { label: "Overview", to: "/overview", icon: ChartNoAxesCombined },
  { label: "Dashboard", to: "/dashboard", icon: Activity },
  { label: "Direct marketplace", to: "/market", icon: Leaf },
  { label: "My lots", to: "/my-lots", icon: PackageSearch },
  { label: "Price outlook", to: "/prices", icon: ChartNoAxesCombined },
  { label: "Participant roles", to: "/roles", icon: BadgeCheck },
  { label: "Marketplace", to: "/auctions", icon: Gavel },
  { label: "Live auctions", to: "/live", icon: Activity },
  { label: "Reverse auctions", to: "/reverse", icon: PackageSearch },
  { label: "My activity", to: "/activity", icon: Activity },
  { label: "Negotiations", to: "/negotiations", icon: Handshake },
  { label: "Grain assessment", to: "/quality", icon: FlaskConical },
  { label: "Model evaluation", to: "/model-evaluation", icon: ChartNoAxesCombined },
  { label: "Inspector queue", to: "/inspections", icon: ClipboardCheck },
  { label: "Certificates", to: "/certificates", icon: BadgeCheck },
  { label: "Warehouse", to: "/warehouse", icon: WarehouseIcon },
  { label: "Shipments", to: "/shipments", icon: Truck },
  { label: "QR passport", to: "/passport", icon: QrCode },
  { label: "My wallet", to: "/wallet", icon: Wallet },
  { label: "Payments", to: "/payments", icon: Wallet },
  { label: "Disputes", to: "/disputes", icon: Gavel },
  { label: "Risk review", to: "/risk", icon: ClipboardCheck },
];
const groups: Record<number, string> = { 0: "Workspace", 2: "Marketplace & participants", 6: "Auction house", 11: "Quality intelligence", 15: "Supply chain", 19: "Payments and risk" };
const ownWalletRoutes = ["/market", "/my-lots", "/roles", "/warehouse", "/shipments", "/passport", "/wallet"];

const legacy: Record<string, string> = { "#auctions": "/auctions", "#quality": "/quality", "#inspections": "/inspections" };
if (location.pathname === "/" && legacy[location.hash]) history.replaceState(null, "", legacy[location.hash]);

function Heading({ title, description }: { title: string; description: string }) {
  return <><header className="page-heading"><h1>{title}</h1><p>{description}</p></header><SectionStrip /></>;
}

function RouteLoading() {
  return <div className="route-loading" role="status" aria-label="Loading view">
    <div className="route-loader">Loading workspace</div>
    <div className="skeleton" />
    <div className="route-skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
  </div>;
}

function AuctionDetail({ reverse = false }: { reverse?: boolean }) {
  const { id } = useParams();
  return <><Heading title={reverse ? "Reverse auction" : "Forward auction"} description="Review the lot, follow confirmed bids, and act on the local chain." />
    <Auctions key={String(id) + reverse} view="detail" auctionId={id} direction={reverse ? "ReverseAuction" : "ForwardAuction"} /></>;
}

function Shell() {
  const route = useLocation();
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const [compact, setCompact] = useState(() => localStorage.getItem("agrotrust-sidebar") === "compact");
  const [theme, setTheme] = useState(() => localStorage.getItem("agrotrust-theme") ?? "dark");
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => { document.documentElement.dataset.theme = theme === "system" ? (query.matches ? "dark" : "light") : theme; };
    localStorage.setItem("agrotrust-theme", theme);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [theme]);

  const ownWallet = useOwnWallet();
  const [account, setAccount] = useState("");
  const [network, setNetwork] = useState("");
  const [walletNotice, setWalletNotice] = useState("");
  const [connecting, setConnecting] = useState(false);
  const { id: walletId, wallets: detectedWallets } = useWalletSelection();
  const activeWallet = detectedWallets.find((entry) => entry.id === walletId);
  const effectiveAccount = ownWallet.unlocked ? ownWallet.address : account;

  useEffect(() => {
    const provider = wallet();
    setAccount("");
    setNetwork("");
    if (!provider) return;
    let live = true;
    const sync = () => void Promise.all([provider.request({method:"eth_accounts"}), provider.request({method:"eth_chainId"})]).then(([accounts, chain]) => {
      if (!live) return;
      setAccount(Array.isArray(accounts) ? String(accounts[0] ?? "") : "");
      setNetwork(String(chain));
    }).catch(() => {});
    sync();
    provider.on?.("accountsChanged", sync);
    provider.on?.("chainChanged", sync);
    return () => { live = false; provider.removeListener?.("accountsChanged", sync); provider.removeListener?.("chainChanged", sync); };
  }, [walletId]);
  useEffect(() => { setMenu(false); if (route.hash === "#create-auction") requestAnimationFrame(() => document.getElementById("create-auction")?.scrollIntoView()); else window.scrollTo(0, 0); }, [route.pathname, route.hash]);

  async function connect() {
    if (!activeWallet && !wallet()) {
      // No extension installed: use the built-in AgroTrust wallet instead of showing an error.
      navigate("/wallet");
      return;
    }
    setConnecting(true);
    setWalletNotice("");
    try {
      const connected = await signer();
      setAccount(await connected.getAddress());
      setNetwork("0x7a69");
    } catch (failure) { setWalletNotice(failure instanceof Error ? failure.message : String(failure)); }
    finally { setConnecting(false); }
  }
  const crumb = navigation.find((item) => item.to === route.pathname)?.label
    ?? (route.pathname.startsWith("/invoices/") ? "Invoice" : route.pathname.startsWith("/reverse/") ? "Reverse auction" : route.pathname.startsWith("/auctions/") ? "Forward auction" : route.pathname.startsWith("/passport") ? "Commodity passport" :"Certificate verification");
  const ownRoute = ownWalletRoutes.some((prefix) => route.pathname.startsWith(prefix));
  const ownWalletLabel = ownWallet.address ? ownWallet.address.slice(0, 6) + "..." + ownWallet.address.slice(-4) + (ownWallet.unlocked ? "" : " (locked)") : (ownRoute ? "AgroTrust wallet" : "Connect wallet");
  // Prefer the built-in AgroTrust wallet when no extension is available or a stored wallet exists; an already connected extension still takes priority.
  const showOwnWallet = ownRoute || ownWallet.unlocked || !activeWallet || (!account && !!ownWallet.address);

  if (route.pathname === "/") return <Landing theme={theme} onTheme={setTheme} />;
  return <div className={"app-shell" + (compact ? " compact-shell" : "")}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <div className="route-progress" key={route.pathname} aria-hidden="true" />
    {menu && <button className="drawer-backdrop" aria-label="Close navigation" onClick={() => setMenu(false)} />}
    <aside id="workspace-navigation" className={"sidebar" + (menu ? " is-open" : "")} onKeyDown={(event) => { if (event.key === "Escape") setMenu(false); }}>
      <NavLink to="/" className="brand" aria-label="AgroTrust landing page"><Brand compact={compact} /></NavLink>
      <nav aria-label="Workspace navigation">
        {navigation.map(({ label, to, icon: Icon }, index) => <div key={to}>
          {groups[index] && <p className="nav-group">{groups[index]}</p>}
          <NavLink to={to} end={to === "/overview"} title={label} aria-label={label}><Icon size={18} aria-hidden="true" /><span>{label}</span></NavLink>
        </div>)}
      </nav>
      <div className="sidebar-foot"><img className="hardhat-symbol" src="/brand/hardhat-dark.svg" alt="" width="60" height="18" /><span className="network-caption">Hardhat development</span><small>Chain 31337</small>
        <button className="collapse-control" type="button" aria-label={compact ? "Expand sidebar" : "Collapse sidebar"} title={compact ? "Expand sidebar" : "Collapse sidebar"} onClick={() => {
          localStorage.setItem("agrotrust-sidebar", compact ? "expanded" : "compact"); setCompact(!compact);
        }}><Menu size={17} aria-hidden="true"/><span>{compact ? "Expand" : "Collapse sidebar"}</span></button>
      </div>
    </aside>
    <div className="workspace-shell">
      <header className="topbar">
        <div className="breadcrumbs"><button className="menu-toggle secondary" aria-controls="workspace-navigation" aria-expanded={menu} aria-label={menu ? "Close navigation" : "Open navigation"} onClick={() => setMenu(!menu)}>{menu ? <X size={19} /> : <Menu size={19} />}</button><span className="breadcrumb-root">Workspace</span><ChevronRight className="breadcrumb-root" size={14} /><strong>{crumb}</strong></div>
        <div className="top-actions"><select aria-label="Color theme" className="theme-select" value={theme} onChange={(event) => setTheme(event.target.value)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>{showOwnWallet ? <NavLink className="wallet-button" to="/wallet" title={ownWallet.unlocked ? "AgroTrust wallet unlocked" : "Open your AgroTrust wallet"}><Wallet size={18} aria-hidden="true" />{ownWalletLabel}</NavLink> : <><span className={"network-pill" + (network && network !== "0x7a69" ? " wrong-network" : "")}>{network && network !== "0x7a69" ? "Wrong network" : "Local test network"}</span><WalletPicker /><button className="wallet-button" disabled={connecting} onClick={() => void connect()}>{activeWallet?.icon ? <img src={activeWallet.icon} alt="" width="20" height="20" /> : <Wallet size={20} aria-hidden="true" />}{connecting ? "Connecting..." : account ? account.slice(0, 6) + "..." + account.slice(-4) : "Connect wallet"}</button></>}</div>
      </header>
      {walletNotice && <div className="toast" role="alert"><span>{walletNotice}</span><button aria-label="Dismiss wallet message" onClick={() => setWalletNotice("")}><X size={17} /></button></div>}
      <main id="main-content" className="main-content">
        <Suspense fallback={<RouteLoading />}><div key={route.pathname} className="route-view"><Routes>
          <Route path="/overview" element={<><Heading title="Trading overview" description="Follow confirmed bids, live auctions and upcoming deadlines." />
            <div className="overview-shortcuts"><NavLink className="primary" to="/auctions#create-auction">Create auction</NavLink><NavLink className="secondary" to="/auctions">Marketplace</NavLink><NavLink className="secondary" to="/market">Direct lots</NavLink><NavLink className="secondary" to="/quality">Assess grain</NavLink></div>
            <Auctions view="overview" account={effectiveAccount} /></>} />
          <Route path="/dashboard" element={<><Heading title="Live dashboard" description="Confirmed on-chain activity across every AgroTrust module." /><Dashboard /></>} />
          <Route path="/market" element={<><Heading title="Direct marketplace" description="Browse inspector-verified whole lots and reserve at a fixed price on chain." /><DirectMarketPage initialTab="catalogue" /></>} />
          <Route path="/my-lots" element={<><Heading title="My lots" description="Register a lot on chain, follow inspection and list it for direct sale." /><DirectMarketPage initialTab="lots" /></>} />
          <Route path="/prices" element={<><Heading title="Price outlook" description="Explore recorded price history and a clearly labelled decision-support forecast." /><PriceBoardPage /></>} />
          <Route path="/roles" element={<><Heading title="Participant roles" description="Check on-chain participant roles and, as registry admin, grant or revoke them." /><DirectMarketPage initialTab="roles" /></>} />
          <Route path="/live" element={<><Heading title="Live auctions" description="Follow open forward and reverse auctions on the local network." /><Auctions key="live" view="market" account={effectiveAccount} liveOnly /></>} />
          <Route path="/auctions" element={<><Heading title="Auction marketplace" description="Browse confirmed listings, compare leading prices, and create a sale." /><Auctions view="market" account={effectiveAccount} /></>} />
          <Route path="/auctions/:id" element={<AuctionDetail />} />
          <Route path="/reverse" element={<><Heading title="Reverse auction requests" description="Open a purchase request and compare offers from suppliers." /><Auctions key="reverse" view="market" direction="ReverseAuction" account={effectiveAccount} /></>} />
          <Route path="/reverse/:id" element={<AuctionDetail reverse />} />
          <Route path="/activity" element={<><Heading title="My trading activity" description="Review confirmed bids and offers from your connected wallet." /><Auctions view="activity" account={effectiveAccount} /></>} />
          <Route path="/negotiations" element={<><Heading title="Negotiation workspace" description="Discuss terms with the other wallet in a private trading thread." /><Workspace key="negotiations" view="negotiations" /></>} />
          <Route path="/quality" element={<><Heading title="AI grain quality assessment" description="Upload one wheat kernel for an advisory image assessment." /><QualityUpload /></>} />
          <Route path="/model-evaluation" element={<><Heading title="Model evaluation" description="See the measured comparison and the limits of the experimental model." /><ModelEvaluation /></>} />
          <Route path="/inspections" element={<><Heading title="Inspector dashboard" description="Request an inspection, review the queue, and record a quality decision." /><Workspace key="inspections" view="inspections" /></>} />
          <Route path="/certificates" element={<><Heading title="Quality certificates" description="Look up the issuer, report hash, and current certificate status." /><Workspace key="verify" view="verify" /></>} />
          <Route path="/certificates/:certificateId" element={<><Heading title="Verify quality certificate" description="Check this certificate against the local registry." /><Workspace key={route.pathname} view="verify" /></>} />
          <Route path="/warehouse" element={<><Heading title="Warehouse" description="Register stock, issue tokenized receipts and reconcile deposits and withdrawals." /><WarehousePage /></>} />
          <Route path="/shipments" element={<><Heading title="Shipments" description="Track custody checkpoints, verify proof of delivery and estimate delay risk." /><ShipmentsPage /></>} />
          <Route path="/passport" element={<><Heading title="QR commodity passport" description="Verify a batch's certificate, receipt and custody history without signing in." /><PassportPage /></>} />
          <Route path="/passport/:lotRef" element={<><Heading title="QR commodity passport" description="Public verification of the recorded history of one batch." /><PassportPage /></>} />
          <Route path="/wallet" element={<><Heading title="Wallet" description="Create, unlock and manage your built-in AgroTrust wallet." /><WalletRoute /></>} />
          <Route path="/payments" element={<><Heading title="Escrow payments" description="Fund escrow, confirm delivery and withdraw released test ETH." /><Payments account={effectiveAccount} /></>} />
          <Route path="/disputes" element={<><Heading title="Dispute resolution" description="Open a dispute with evidence or record an arbitrator decision." /><Disputes account={effectiveAccount} /></>} />
          <Route path="/invoices/:orderId" element={<><Heading title="Escrow invoice" description="A record generated from the confirmed on-chain order." /><InvoicePage /></>} />
          <Route path="/risk" element={<><Heading title="Risk review" description="Advisory transaction risk scores for authorized reviewers." /><RiskDashboard /></>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes></div></Suspense>
      </main>
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><Shell /><LiveTrace /></BrowserRouter></StrictMode>);
