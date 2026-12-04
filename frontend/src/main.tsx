import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Activity, ArrowUpRight, BadgeCheck, ChartNoAxesCombined, ChevronRight, ClipboardCheck, FlaskConical, Gavel, Handshake, Leaf, Menu, PackageSearch, Wallet, X } from "lucide-react";
import { Workspace } from "./Workspace";
import { Auctions } from "./Auctions";
import { ModelEvaluation } from "./ModelEvaluation";
import { QualityUpload } from "./QualityUpload";
import { signer, wallet } from "./chain";
import "./style.css";

const navigation = [
  { label: "Overview", to: "/", icon: ChartNoAxesCombined },
  { label: "Marketplace", to: "/auctions", icon: Gavel },
  { label: "Reverse auctions", to: "/reverse", icon: PackageSearch },
  { label: "My activity", to: "/activity", icon: Activity },
  { label: "Negotiations", to: "/negotiations", icon: Handshake },
  { label: "Grain assessment", to: "/quality", icon: FlaskConical },
  { label: "Model evaluation", to: "/model-evaluation", icon: ChartNoAxesCombined },
  { label: "Inspector queue", to: "/inspections", icon: ClipboardCheck },
  { label: "Certificates", to: "/certificates", icon: BadgeCheck },
];

const legacy: Record<string, string> = { "#auctions": "/auctions", "#quality": "/quality", "#inspections": "/inspections" };
if (location.pathname === "/" && legacy[location.hash]) history.replaceState(null, "", legacy[location.hash]);

function Heading({ title, description }: { title: string; description: string }) {
  return <header className="page-heading"><h1>{title}</h1><p>{description}</p></header>;
}

function AuctionDetail({ reverse = false }: { reverse?: boolean }) {
  const { id } = useParams();
  return <><Heading title={reverse ? "Reverse auction" : "Forward auction"} description="Review the lot, follow confirmed bids, and act on the local chain." />
    <Auctions key={String(id) + reverse} view="detail" auctionId={id} direction={reverse ? "ReverseAuction" : "ForwardAuction"} /></>;
}

function Shell() {
  const route = useLocation();
  const [menu, setMenu] = useState(false);
  const [account, setAccount] = useState("");
  const [network, setNetwork] = useState("");
  const [walletNotice, setWalletNotice] = useState("");
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    const provider = wallet();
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
  }, []);
  useEffect(() => { setMenu(false); window.scrollTo(0, 0); }, [route.pathname]);

  async function connect() {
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
    ?? (route.pathname.startsWith("/reverse/") ? "Reverse auction" : route.pathname.startsWith("/auctions/") ? "Forward auction" : "Certificate verification");

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    {menu && <button className="drawer-backdrop" aria-label="Close navigation" onClick={() => setMenu(false)} />}
    <aside id="workspace-navigation" className={"sidebar" + (menu ? " is-open" : "")} onKeyDown={(event) => { if (event.key === "Escape") setMenu(false); }}>
      <NavLink to="/" className="brand"><span className="brand-icon"><Leaf size={20} /></span><span>AgroTrust<small>Commodity workspace</small></span></NavLink>
      <nav aria-label="Workspace navigation">
        {navigation.map(({ label, to, icon: Icon }) => <NavLink key={to} to={to} end={to === "/"}><Icon size={18} aria-hidden="true" /><span>{label}</span></NavLink>)}
      </nav>
      <div className="sidebar-foot"><span className="environment-dot" /> Local development <small>Hardhat | Chain 31337</small></div>
    </aside>
    <div className="workspace-shell">
      <header className="topbar">
        <div className="breadcrumbs"><button className="menu-toggle secondary" aria-controls="workspace-navigation" aria-expanded={menu} aria-label={menu ? "Close navigation" : "Open navigation"} onClick={() => setMenu(!menu)}>{menu ? <X size={19} /> : <Menu size={19} />}</button><span className="breadcrumb-root">Workspace</span><ChevronRight className="breadcrumb-root" size={14} /><strong>{crumb}</strong></div>
        <div className="top-actions"><span className={"network-pill" + (network && network !== "0x7a69" ? " wrong-network" : "")}>{network && network !== "0x7a69" ? "Wrong network" : "Local test network"}</span><button className="wallet-button" disabled={connecting} onClick={() => void connect()}><Wallet size={17} aria-hidden="true" />{connecting ? "Connecting..." : account ? account.slice(0, 6) + "..." + account.slice(-4) : "Connect wallet"}</button></div>
      </header>
      {walletNotice && <div className="toast" role="alert"><span>{walletNotice}</span><button aria-label="Dismiss wallet message" onClick={() => setWalletNotice("")}><X size={17} /></button></div>}
      <main id="main-content" className="main-content">
        <Routes>
          <Route path="/" element={<><Heading title="Trading overview" description="Follow commodity auctions, recent bids, and quality workflows." />
            <section className="harvest-banner"><div><h2>Trade with a clearer view of your grain.</h2><p>Find active lots, compare offers, and verify quality records in one workspace.</p><NavLink className="hero-link" to="/auctions">Browse marketplace <ArrowUpRight size={17} /></NavLink></div><img src="/wheat-field.jpg" alt="Ripe wheat growing in a field" /></section>
            <Auctions view="overview" account={account} /></>} />
          <Route path="/auctions" element={<><Heading title="Auction marketplace" description="Browse confirmed listings, compare leading prices, and create a sale." /><Auctions view="market" account={account} /></>} />
          <Route path="/auctions/:id" element={<AuctionDetail />} />
          <Route path="/reverse" element={<><Heading title="Reverse auction requests" description="Open a purchase request and compare offers from suppliers." /><Auctions view="market" direction="ReverseAuction" account={account} /></>} />
          <Route path="/reverse/:id" element={<AuctionDetail reverse />} />
          <Route path="/activity" element={<><Heading title="My trading activity" description="Review confirmed bids and offers from your connected wallet." /><Auctions view="activity" account={account} /></>} />
          <Route path="/negotiations" element={<><Heading title="Negotiation workspace" description="Discuss terms with the other wallet in a private trading thread." /><Workspace key="negotiations" view="negotiations" /></>} />
          <Route path="/quality" element={<><Heading title="AI grain quality assessment" description="Upload one wheat kernel for an advisory image assessment." /><QualityUpload /></>} />
          <Route path="/model-evaluation" element={<><Heading title="Model evaluation" description="See the measured comparison and the limits of the experimental model." /><ModelEvaluation /></>} />
          <Route path="/inspections" element={<><Heading title="Inspector dashboard" description="Request an inspection, review the queue, and record a quality decision." /><Workspace key="inspections" view="inspections" /></>} />
          <Route path="/certificates" element={<><Heading title="Quality certificates" description="Look up the issuer, report hash, and current certificate status." /><Workspace key="verify" view="verify" /></>} />
          <Route path="/certificates/:certificateId" element={<><Heading title="Verify quality certificate" description="Check this certificate against the local registry." /><Workspace key={route.pathname} view="verify" /></>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><Shell /></BrowserRouter></StrictMode>);
