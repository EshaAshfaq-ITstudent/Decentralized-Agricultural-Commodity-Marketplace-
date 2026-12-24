import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, BadgeCheck, Pause, Play, QrCode, Truck, Wallet, Warehouse, Wheat } from "lucide-react";
import { rpc } from "./chain";
import { ChainBackdrop } from "./ChainBackdrop";
import mark from "./harvest-mark.svg";
import "./landing.css";
import "./landing-fx.css";
import "./landing-pro.css";
import "./landing-chain.css";

const crops = [
  { name: "Wheat", note: "Bread wheat", photo: "wheat", route: "/auctions" },
  { name: "Rice", note: "Basmati paddy", photo: "rice", route: "/auctions" },
  { name: "Maize", note: "Yellow maize", photo: "maize", route: "/reverse" },
];
const stages = [
  { title: "The harvest", text: "Growers bring a lot to market. Buyers can follow its reference through the trade.", image: "daylight", route: "/auctions", action: "Browse lots" },
  { title: "Quality intelligence", text: "Grain images help flag potential defects. An authorized inspector makes the decision.", image: "lab", route: "/quality", action: "Open Grain Lab" },
  { title: "The exchange", text: "Buyers bid up in forward auctions. Suppliers compete with lower offers in reverse auctions.", image: "maize", route: "/reverse", action: "See reverse auctions" },
  { title: "Recorded on chain", text: "Trace confirmed bids and check a certificate’s issuer and current registry status.", image: "field", route: "/certificates", action: "Verify a certificate" },
];
const demos = [
  { title: "Grain intelligence", text: "Image assessment is advisory. The inspector reviews the evidence and makes the decision.", link: "/quality", action: "Open Grain Lab" },
  { title: "Blockchain auctions", text: "Forward bids rise for a seller’s lot. Reverse offers fall for a buyer’s request.", link: "/auctions", action: "Open marketplace" },
  { title: "Certificate verification", text: "Look up an issuer, expiry and current status against the registry.", link: "/certificates", action: "Verify a certificate" },
];
const repo = "https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-";
const photo = (name: string) => "/harvest/" + name + ".webp";
const heroSlides = [
  {
    kicker: "The Harvest Exchange",
    title: ["From soil", "to settlement."],
    description: "Trade agricultural commodities with visible bids, traceable lots, and grain quality you can verify.",
    action: "Explore the Exchange",
    to: "/auctions",
    image: "daylight",
    glassTitle: "Quality you can trace",
    glassText: "Check the issuer and current status of an on-chain certificate.",
  },
  {
    kicker: "Quality intelligence",
    title: ["Quality you", "can verify."],
    description: "Upload a wheat kernel for an advisory assessment, then let an authorized inspector certify the lot on chain.",
    action: "Open Grain Lab",
    to: "/quality",
    image: "lab",
    glassTitle: "Inspector approved",
    glassText: "Image intelligence advises. The authorized inspector makes the decision.",
  },
  {
    kicker: "Warehouse to passport",
    title: ["Trace every", "handover."],
    description: "Tokenized warehouse receipts, custody checkpoints and public QR passports keep each lot's journey visible.",
    action: "Trace the supply chain",
    to: "/warehouse",
    image: "field",
    glassTitle: "Public verification",
    glassText: "Anyone can scan a lot and verify its certificate, receipt and custody trail.",
  },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className={"harvest-brand" + (compact ? " compact" : "")}><img src={mark} alt="" width="36" height="36" /><span>agrotrust</span></span>;
}

/** Animated on-chain ledger mesh laid over the hero landscape. */
function HeroNetwork() {
  const nodes = [
    [90, 300, 5], [230, 250, 4], [370, 330, 6], [520, 250, 4], [660, 320, 5], [810, 240, 6], [950, 310, 4], [1090, 250, 5],
    [160, 480, 3], [430, 470, 4], [740, 480, 3], [1010, 470, 4],
  ];
  return <div className="hero-chain" aria-hidden="true">
    <svg viewBox="0 0 1200 760" preserveAspectRatio="xMidYMid slice" focusable="false">
      <g className="hero-chain-paths">
        <path d="M90 300 L230 250 L370 330 L520 250 L660 320 L810 240 L950 310 L1090 250" />
        <path d="M230 250 L160 480 L430 470 L520 250" />
        <path d="M660 320 L740 480 L1010 470 L950 310" />
        <path className="is-alt" d="M370 330 L430 470" />
        <path className="is-alt" d="M810 240 L1010 470" />
        <path className="is-alt" d="M950 310 L1090 250" />
      </g>
      <g className="hero-chain-blocks">
        <rect x="730" y="118" width="54" height="54" rx="12" />
        <rect x="1000" y="168" width="42" height="42" rx="10" />
        <rect x="556" y="78" width="34" height="34" rx="8" />
        <rect x="322" y="182" width="28" height="28" rx="7" />
      </g>
      <g className="hero-chain-nodes">
        {nodes.map(([cx, cy, r], index) => <g key={index} style={{ "--n": index } as CSSProperties}>
          <circle cx={cx} cy={cy} r={r + 9} className="halo" />
          <circle cx={cx} cy={cy} r={r} className="core" />
        </g>)}
      </g>
    </svg>
  </div>;
}

function useRotation(advance: () => void, delay: number) {
  const region = useRef<HTMLElement>(null);
  const advanceRef = useRef(advance);
  useEffect(() => { advanceRef.current = advance; }, [advance]);
  useEffect(() => {
    const section = region.current;
    if (!section) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(timer);
      if (!entry.isIntersecting) return;
      timer = window.setInterval(() => {
        if (!reduced.matches && !document.hidden && !section.matches(":focus-within") && !section.querySelector("a:hover, button:hover")) advanceRef.current();
      }, delay);
    }, { threshold: .35 });
    observer.observe(section);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, [delay]);
  return region;
}

function Journey() {
  const track = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState(0);
  const count = stages.length;
  const wrap = (index: number) => ((index % count) + count) % count;
  const active = wrap(turn);
  const go = (index: number) => {
    const next = wrap(index);
    const rail = track.current;
    setTurn(turn + index - active);
    if (!rail || !matchMedia("(max-width: 700px), (prefers-reduced-motion: reduce)").matches) return;
    const card = rail.children[next] as HTMLElement;
    rail.scrollTo({ left: card.offsetLeft - (rail.children[0] as HTMLElement).offsetLeft,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(next - active) > 1 ? "instant" : "smooth" });
  };
  const region = useRotation(() => go(active + 1), 2800);
  return <section className="field-journey" id="how-it-works" ref={region} aria-label="Four scenes from harvest to settlement" onKeyDown={(event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    go(active + (event.key === "ArrowRight" ? 1 : -1));
  }}>
    <div className="reel-pin">
      <div className="reel-header"><div><p className="field-kicker">The journey</p><h2>Follow the lot.</h2></div>
        <div className="reel-controls"><button type="button" aria-label="Previous scene" onClick={() => go(active - 1)}><ArrowLeft size={20} /></button>
          <span>0{active + 1} / 0{count}</span><i className="reel-progress" key={active} aria-hidden="true" /><button type="button" aria-label="Next scene" onClick={() => go(active + 1)}><ArrowRight size={20} /></button>
          </div>
      </div>
      <div className="reel-track" ref={track} onScroll={(event) => {
        if (!matchMedia("(max-width: 700px), (prefers-reduced-motion: reduce)").matches) return;
        const rail = event.currentTarget;
        const first = rail.children[0] as HTMLElement;
        const second = rail.children[1] as HTMLElement;
        const index = Math.round(rail.scrollLeft / (second.offsetLeft - first.offsetLeft || 1));
        setTurn(Math.min(count - 1, Math.max(0, index)));
      }}>{stages.map((stage, index) => {
        const position = wrap(index - active);
        return <article className="reel-card" key={stage.title} data-orbit={position} style={{ "--orbit-angle": ((index - turn) * 90) + "deg" } as CSSProperties}>
          <img src={photo(stage.image)} alt="" loading="lazy" /><div className="reel-caption"><p className="field-kicker">Scene 0{index + 1}</p><h3>{stage.title}</h3><p>{stage.text}</p>
          <Link to={stage.route}>{stage.action} <ArrowUpRight size={16} /></Link></div>
        </article>;
      })}</div>
    </div>
  </section>;
}
const marquee = ["Forward auctions", "Reverse auctions", "Grain quality assessment", "Quality certificates", "Warehouse receipts", "Shipment custody", "QR commodity passport", "Built-in wallet"];
const chainSteps = [
  { icon: Warehouse, title: "Warehouse", text: "Register stock and issue a tokenized receipt backed by a valid certificate.", to: "/warehouse" },
  { icon: Truck, title: "Shipments", text: "Follow custody hand-overs and checkpoints, then verify proof of delivery.", to: "/shipments" },
  { icon: QrCode, title: "QR passport", text: "Anyone can scan a lot and verify its certificate, receipt and custody trail.", to: "/passport" },
  { icon: Wallet, title: "My wallet", text: "A self-custody wallet built in. Every action is confirmed before it is signed.", to: "/wallet" },
];
const stats = [
  { to: crops.length, label: "Commodities" }, { to: 2, label: "Auction directions" }, { to: 5, label: "Shipment stages tracked" }, { to: 3, label: "Checks on every passport" },
];

/** Number that counts up once when it scrolls into view. */
function CountStat({ to, label }: { to: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(to); return; }
    let frame = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / 1400);
        setShown(Math.round(to * (1 - Math.pow(1 - t, 3))));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: .5 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(frame); };
  }, [to]);
  return <div className="fx-stat" ref={box}><strong>{shown}</strong><span>{label}</span></div>;
}

export function Landing({ theme, onTheme }: { theme: string; onTheme: (value: string) => void }) {
  const hero = useRef<HTMLElement>(null);
  const [demo, setDemo] = useState(0);
  const [heroSlide, setHeroSlide] = useState(0);
  const [heroEpoch, setHeroEpoch] = useState(0);
  const [autoplay, setAutoplay] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const technology = useRotation(() => setDemo((current) => (current + 1) % demos.length), 3800);
  const [localChain, setLocalChain] = useState(false);
  useEffect(() => {
    let mounted = true;
    void rpc.getNetwork().then(({ chainId }) => {
      if (mounted) setLocalChain(chainId === 31337n);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const section = hero.current;
    if (!section || !autoplay) return;
    let timer = 0;
    let visible = false;
    let disposed = false;
    const paused = () => document.hidden || !!section.querySelector(".hero-ui:hover, .hero-ui:focus-within");
    function wait(delay: number) { window.clearTimeout(timer); timer = window.setTimeout(tick, delay); }
    function tick() {
      if (disposed || !visible) return;
      if (paused()) { wait(250); return; }
      setHeroSlide((current) => (current + 1) % heroSlides.length);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) wait(6200);
      else window.clearTimeout(timer);
    }, { threshold: .25 });
    observer.observe(section);
    return () => { disposed = true; observer.disconnect(); window.clearTimeout(timer); };
  }, [heroSlide, heroEpoch, autoplay]);

  const showHeroSlide = (index: number) => {
    setHeroSlide(index);
    setHeroEpoch((current) => current + 1);
  };

  useEffect(() => {
    const canvas = hero.current;
    if (!canvas) return;
    const input = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let width = 1, height = 1, frame = 0, x = 0, y = 0, targetX = 0, targetY = 0, alpha = 0, targetAlpha = 0;
    const render = () => {
      x += (targetX - x) * .14;
      y += (targetY - y) * .14;
      alpha += (targetAlpha - alpha) * .18;
      canvas.style.setProperty("--x", String(x));
      canvas.style.setProperty("--y", String(y));
      canvas.style.setProperty("--lens-x", ((x + .5) * width) + "px");
      canvas.style.setProperty("--lens-y", ((y + .5) * height) + "px");
      canvas.style.setProperty("--lens-opacity", String(alpha));
      frame = Math.abs(targetX - x) + Math.abs(targetY - y) + Math.abs(targetAlpha - alpha) > .002 ? requestAnimationFrame(render) : 0;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
    const move = (event: PointerEvent) => {
      if (!input.matches || event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      targetX = (event.clientX - rect.left) / width - .5;
      targetY = (event.clientY - rect.top) / height - .5;
      targetAlpha = (event.target as HTMLElement).closest(".hero-ui") ? 0 : 1;
      schedule();
    };
    const leave = () => { targetX = targetY = targetAlpha = 0; schedule(); };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    input.addEventListener("change", leave);
    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      input.removeEventListener("change", leave);
    };
  }, []);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".field-landing");
    if (!root) return;
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      root.style.setProperty("--fx-p", String(max > 0 ? Math.min(1, scrollY / max) : 0));
      root.toggleAttribute("data-scrolled", scrollY > 24);
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => removeEventListener("scroll", onScroll);
    const io = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.setAttribute("data-rv", "in"); io.unobserve(entry.target); }
    }), { threshold: .12, rootMargin: "0px 0px -8% 0px" });
    root.querySelectorAll<HTMLElement>(".field-heading, .field-crop, .fx-stat, .fx-step, .fx-reveal, .field-demo-controls, .footer-call, .footer-links nav, .footer-signature").forEach((node) => {
      node.style.setProperty("--d", (Array.prototype.indexOf.call(node.parentElement?.children ?? [], node) * 110) + "ms");
      node.setAttribute("data-rv", "out");
      io.observe(node);
    });
    const tilt = (event: PointerEvent) => {
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(".field-crop, .fx-step");
      if (!card || event.pointerType !== "mouse") return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--rx", ((event.clientY - box.top) / box.height - .5) * -9 + "deg");
      card.style.setProperty("--ry", ((event.clientX - box.left) / box.width - .5) * 11 + "deg");
      card.style.setProperty("--gx", event.clientX - box.left + "px");
      card.style.setProperty("--gy", event.clientY - box.top + "px");
    };
    const untilt = (event: PointerEvent) => {
      const card = (event.target as HTMLElement | null)?.closest<HTMLElement>(".field-crop, .fx-step");
      card?.style.setProperty("--rx", "0deg"); card?.style.setProperty("--ry", "0deg");
    };
    root.addEventListener("pointermove", tilt);
    root.addEventListener("pointerout", untilt);
    return () => { io.disconnect(); removeEventListener("scroll", onScroll); root.removeEventListener("pointermove", tilt); root.removeEventListener("pointerout", untilt); };
  }, []);

  const activeHero = heroSlides[heroSlide];

  return <div className="field-landing" id="page-top">
    <ChainBackdrop variant="landing" />
    <div className="fx-progress" aria-hidden="true" />
    <main id="main-content">
      <section className="field-hero" ref={hero} data-hero-slide={heroSlide} data-autoplay={autoplay ? "true" : "false"} aria-labelledby="landing-title">
        <div className="fx-dust" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}</div>
        <div className="hero-landscape" aria-hidden="true">{heroSlides.map((slide, index) => <img key={slide.image} src={photo(slide.image)} alt="" data-slide={index} className={index === heroSlide ? "is-active" : ""} fetchPriority={index === 0 ? "high" : "low"} loading={index === 0 ? "eager" : "lazy"} decoding="async" />)}</div>
        <div className="hero-mid" aria-hidden="true"><img src={photo("stalks")} alt="" /></div>
        <div className="hero-lens" aria-hidden="true"><img key={activeHero.image} src={photo(activeHero.image)} alt="" /></div>
        <div className="hero-front" aria-hidden="true"><img src={photo("stalks")} alt="" /></div>
        <HeroNetwork />
        <header className="field-header hero-ui">
          <Link to="/" aria-label="AgroTrust home"><Brand /></Link>
          <nav aria-label="Public navigation"><a href="#how-it-works">The journey</a><a href="#technology">Technology</a><Link to="/auctions">Marketplace</Link></nav>
          <div className="hero-nav-actions"><select value={theme} onChange={(event) => onTheme(event.target.value)} aria-label="Color theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select><Link className="field-button" viewTransition to="/overview">Open workspace <ArrowUpRight size={15} /></Link></div>
        </header>
        <div className="hero-panel hero-ui" id="about">
          <div className="hero-panel-inner" key={heroSlide}>
            <p className="field-kicker"><Wheat size={16} /> {activeHero.kicker}</p>
            <h1 id="landing-title"><span className="fx-line"><span>{activeHero.title[0]}</span></span><br /><span className="fx-line"><span>{activeHero.title[1]}</span></span></h1>
            <p className="hero-description">{activeHero.description}</p>
            <div className="hero-cta-row">
              <Link className="field-button hero-magnetic" viewTransition to={activeHero.to}>{activeHero.action} <ArrowUpRight size={19} /></Link>
            </div>
          </div>
          <div className="hero-slide-controls">
            <div className="hero-dots" role="group" aria-label="Hero slides">
              {heroSlides.map((slide, index) => <button key={slide.kicker} type="button" aria-label={"Show slide " + (index + 1) + ": " + slide.kicker} aria-current={index === heroSlide ? "true" : undefined} className={index === heroSlide ? "is-active" : ""} onClick={() => showHeroSlide(index)}>
                <span>0{index + 1}</span><i aria-hidden="true" />
              </button>)}
            </div>
            <button type="button" className="hero-autoplay" aria-label={autoplay ? "Pause hero slideshow" : "Play hero slideshow"} aria-pressed={!autoplay} onClick={() => setAutoplay((current) => !current)}>
              {autoplay ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}<span>{autoplay ? "Pause" : "Play"}</span>
            </button>
          </div>
        </div>
        <aside className="hero-glass hero-ui" aria-live={autoplay ? "off" : "polite"}><BadgeCheck size={22} aria-hidden="true" /><div key={heroSlide} className="hero-glass-copy"><strong>{activeHero.glassTitle}</strong><p>{activeHero.glassText}</p></div></aside>
        <a className="hero-down hero-ui" href="#commodities" aria-label="Scroll to commodities"><ArrowDown size={23} /></a>
      </section>
      <section className="field-section field-catalog" id="commodities">
        <div className="field-heading"><p className="field-kicker">The commodities</p><h2>Know what you trade.</h2></div>
        <div className="field-crop-grid">{crops.map((crop) => <Link className="field-crop" key={crop.name} to={crop.route}>
          <img src={photo(crop.photo)} alt="" loading="lazy" /><div><small>{crop.note}</small><strong>{crop.name}</strong><ArrowUpRight aria-hidden="true" /></div>
        </Link>)}</div>
      </section>
      <div className="fx-marquee" aria-hidden="true"><div>{[0, 1].map((n) => <ul key={n}>{marquee.map((item) => <li key={item}>{item}</li>)}</ul>)}</div></div>
      <section className="field-section fx-stats" aria-label="AgroTrust at a glance">{stats.map((item) => <CountStat key={item.label} {...item} />)}</section>
      <Journey />
      <section className="field-section fx-chain" id="supply-chain">
        <div className="field-heading"><p className="field-kicker">The supply chain</p><h2>From warehouse to passport.</h2></div>
        <div className="fx-steps">{chainSteps.map((step, index) => <Link className="fx-step" to={step.to} key={step.title}>
          <span className="fx-step-icon"><step.icon size={24} aria-hidden="true" /></span><small>Step 0{index + 1}</small><h3>{step.title}</h3><p>{step.text}</p><span className="fx-step-go">Open <ArrowUpRight size={16} aria-hidden="true" /></span></Link>)}</div>
      </section>
      <section className="field-tech" id="technology" ref={technology}>
        <div className="field-section">
          <div className="field-heading"><p className="field-kicker">The technology</p><h2>See the evidence.</h2></div>
          <div className="field-demo-controls" aria-label="Technology demonstrations">{demos.map((item, index) => <button type="button" aria-pressed={index === demo} onClick={() => setDemo(index)} key={item.title}>{item.title}</button>)}</div>
          <div className="field-demo" key={demo}>
            <div className={"field-demo-art field-demo-" + demo} aria-hidden="true">
              {demo === 0 && <><img src={photo("lab")} alt="" loading="lazy" /><i /><span>Possible defect → inspector review</span></>}
              {demo === 1 && <><img src="/brand/ethereum.svg" alt="" /><div><span>FORWARD</span><strong>0.40 → 0.46 ETH</strong><span>REVERSE</span><strong>0.50 → 0.44 ETH</strong></div></>}
              {demo === 2 && <><div>Quality certificate<hr />Issuer · Report · Expiry</div><i /><BadgeCheck size={55} /></>}
            </div>
            <div><p className="field-kicker">Illustrative demonstration</p><h3>{demos[demo].title}</h3><p>{demos[demo].text}</p><Link className="field-button" to={demos[demo].link}>{demos[demo].action} <ArrowUpRight size={18} /></Link></div>
          </div>
        </div>
      </section>
    </main>
    <footer className="field-footer">
      <div className="footer-call"><div><h2>A better way to trade.</h2><p>Rooted in agriculture. Built on trust.</p></div><Link className="field-button" viewTransition to="/auctions">Enter Exchange <ArrowUpRight size={19} /></Link></div>
      <div className="footer-links">
        <nav aria-label="Exchange"><h3>Exchange</h3><Link to="/auctions">Marketplace</Link><Link to="/auctions#create-auction">Forward auctions</Link><Link to="/reverse">Reverse auctions</Link><Link to="/activity">My activity</Link></nav>
        <nav aria-label="Technology"><h3>Technology</h3><Link to="/quality">Grain assessment</Link><Link to="/model-evaluation">Model evaluation</Link><a href="#technology" onClick={() => setDemo(1)}>Blockchain information</a><Link to="/certificates">Verify certificate</Link></nav>
        <nav aria-label="AgroTrust"><h3>AgroTrust</h3><a href="#how-it-works">Our journey</a><a href="#about">About the project</a><a href={repo}><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38l-.01-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.81.06 1.23.83 1.23.83.71 1.22 1.87.87 2.32.67.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.58.82-2.14-.08-.2-.35-1.01.08-2.1 0 0 .67-.22 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.43 1.09.16 1.9.08 2.1.51.56.82 1.27.82 2.14 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.19c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg> GitHub repository</a><a href={repo + "/blob/member-2/29-harvest-exchange/docs/development/member-2-handover.md"}>Documentation</a></nav>
      </div>
      <div className="footer-signature"><Link to="/" aria-label="AgroTrust home"><Brand /></Link><span>© 2026 AgroTrust{localChain && <small className="footer-network"> · Local chain 31337 connected</small>}</span><a href="#page-top" aria-label="Back to top"><ArrowUp size={22} /></a></div>
    </footer>
  </div>;
}