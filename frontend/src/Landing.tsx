import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUpRight, BadgeCheck, Wheat } from "lucide-react";
import mark from "./harvest-mark.svg";
import "./landing.css";

const crops = [
  { name: "Wheat", note: "Bread wheat", photo: "wheat", route: "/auctions" },
  { name: "Rice", note: "Basmati paddy", photo: "rice", route: "/auctions" },
  { name: "Maize", note: "Yellow maize", photo: "maize", route: "/reverse" },
];
const stages = [
  ["From the field.", "A trade begins with a lot. Growers list what they have and buyers describe what they need.", "wheat"],
  ["Through the laboratory.", "Image assessment supports the inspector. An authorized person still makes the quality decision.", "rice"],
  ["Into the exchange.", "Buyers compete by raising bids in forward auctions. In reverse auctions, suppliers compete with lower offers.", "maize"],
  ["Recorded on chain.", "Confirmed bids, finalization and issued certificates can be traced to their blockchain records.", "field"],
];
const demos = [
  { title: "Grain intelligence", text: "An image can flag a possible defect. The inspector reviews the evidence and makes the decision.", link: "/quality", action: "Open Grain Lab" },
  { title: "Blockchain auctions", text: "Forward bids rise for a seller’s lot. Reverse offers fall for a buyer’s request.", link: "/auctions", action: "Open marketplace" },
  { title: "Certificate verification", text: "Look up a certificate’s issuer, expiry and current status against the registry.", link: "/certificates", action: "Verify a certificate" },
];
const photo = (name: string) => "/harvest/" + name + ".webp";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className={"harvest-brand" + (compact ? " compact" : "")}><img src={mark} alt="" width="36" height="36" /><span>agrotrust</span></span>;
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [demo, setDemo] = useState(0);

  useEffect(() => {
    const page = root.current;
    if (!page) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const pointer = matchMedia("(hover: hover) and (pointer: fine)");
    const cleanups = Array.from(page.querySelectorAll<HTMLElement>("[data-depth]"), (surface) => {
      let frame = 0;
      let x = 0, y = 0, targetX = 0, targetY = 0;
      const render = () => {
        x += (targetX - x) * .12;
        y += (targetY - y) * .12;
        surface.style.setProperty("--mx", String(x));
        surface.style.setProperty("--my", String(y));
        frame = Math.abs(targetX - x) + Math.abs(targetY - y) > .002 ? requestAnimationFrame(render) : 0;
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
      const move = (event: PointerEvent) => {
        if (event.pointerType !== "mouse" || !pointer.matches || motion.matches) return;
        const rect = surface.getBoundingClientRect();
        targetX = 2 * (event.clientX - rect.left) / rect.width - 1;
        targetY = 2 * (event.clientY - rect.top) / rect.height - 1;
        schedule();
      };
      const reset = () => { targetX = targetY = 0; schedule(); };
      surface.addEventListener("pointermove", move);
      surface.addEventListener("pointerleave", reset);
      motion.addEventListener("change", reset);
      return () => {
        cancelAnimationFrame(frame);
        surface.removeEventListener("pointermove", move);
        surface.removeEventListener("pointerleave", reset);
        motion.removeEventListener("change", reset);
      };
    });
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("field-arrived");
        observer.unobserve(entry.target);
      }
    }, { threshold: .22 });
    page.querySelectorAll("[data-reveal]").forEach((node) => observer.observe(node));

    const area = page.querySelector<HTMLElement>(".field-trail");
    let lastX = 0, lastY = 0, index = 0;
    const trail = (event: PointerEvent) => {
      if (!area || !pointer.matches || motion.matches || event.pointerType !== "mouse") return;
      if (Math.hypot(event.clientX - lastX, event.clientY - lastY) < 85) return;
      lastX = event.clientX;
      lastY = event.clientY;
      const bounds = area.getBoundingClientRect();
      const image = new Image();
      image.src = photo(crops[index++ % crops.length].photo);
      image.alt = "";
      image.style.left = (event.clientX - bounds.left) + "px";
      image.style.top = (event.clientY - bounds.top) + "px";
      image.addEventListener("animationend", () => image.remove(), { once: true });
      if (area.childElementCount >= 5) area.firstElementChild?.remove();
      area.append(image);
    };
    const clearTrail = () => area?.replaceChildren();
    area?.addEventListener("pointermove", trail);
    motion.addEventListener("change", clearTrail);
    return () => {
      observer.disconnect();
      cleanups.forEach((cleanup) => cleanup());
      area?.removeEventListener("pointermove", trail);
      motion.removeEventListener("change", clearTrail);
      clearTrail();
    };
  }, []);

  return <div className="field-landing" ref={root}>
    <header className="field-header">
      <Link to="/" aria-label="AgroTrust home"><Brand /></Link>
      <nav aria-label="Public navigation"><a href="#how-it-works">The journey</a><a href="#technology">Technology</a><Link viewTransition to="/overview">Workspace <ArrowUpRight size={16} /></Link></nav>
    </header>
    <main id="main-content">
      <section className="field-hero" data-depth>
        <div className="field-backdrop"><img src={photo("field")} alt="" fetchPriority="high" /></div>
        <div className="field-light" aria-hidden="true" />
        <div className="field-stalk" aria-hidden="true"><img src="/harvest/stalk.svg" alt="" /></div>
        <div className="field-hero-copy">
          <p className="field-kicker"><Wheat size={17} /> The Harvest Exchange</p>
          <h1><span>From soil</span> <span>to settlement<span className="field-period">.</span></span></h1>
          <p className="field-intro">An agricultural exchange for visible bids, traceable lots, and grain quality you can verify.</p>
          <Link className="field-button field-magnetic" data-depth viewTransition to="/auctions">Explore the Exchange <ArrowUpRight size={19} /></Link>
        </div>
        <aside className="field-glass"><Wheat size={22} aria-hidden="true" /><p>Follow the lot</p><span>From the first bid to the inspection record.</span></aside>
        <a className="field-scroll" href="#commodities"><ArrowDown size={19} /> Explore the harvest</a>
      </section>

      <section className="field-section field-catalog" id="commodities">
        <div className="field-heading"><p className="field-kicker">The commodities</p><h2>Know what<br />you trade.</h2></div>
        <div className="field-crop-grid">{crops.map((crop) => <Link className="field-crop" data-reveal data-depth key={crop.name} to={crop.route}>
          <img src={photo(crop.photo)} alt="" loading="lazy" /><div><small>{crop.note}</small><strong>{crop.name}</strong><ArrowUpRight aria-hidden="true" /></div>
        </Link>)}</div>
        <div className="field-trail" aria-hidden="true" />
      </section>

      <div className={"field-strip" + (paused ? " field-paused" : "")}>
        <div className="field-strip-window"><div className="field-strip-track">{[false, true].map((duplicate) => <span key={String(duplicate)} aria-hidden={duplicate || undefined}>Wheat ✦ Rice ✦ Maize ✦ Transparency ✦ Traceability ✦ Trust ✦&nbsp;</span>)}</div></div>
        <button type="button" onClick={() => setPaused(!paused)}>{paused ? "Play ticker" : "Pause ticker"}</button>
      </div>

      <section className="field-section field-journey" id="how-it-works">
        <div className="field-heading"><p className="field-kicker">The journey</p><h2>Follow the lot.</h2></div>
        <ol>{stages.map(([title, text, image], index) => <li key={title} data-reveal>
          <div className="field-stage-copy"><span className="field-stage-number">{String(index + 1).padStart(2, "0")}</span><h3>{title}</h3><p>{text}</p></div>
          <figure><img src={photo(image)} alt="" loading="lazy" /></figure>
        </li>)}</ol>
      </section>

      <section className="field-tech" id="technology">
        <div className="field-section">
          <div className="field-heading"><p className="field-kicker">The technology</p><h2>See the evidence.</h2></div>
          <div className="field-demo-controls" aria-label="Technology demonstrations">{demos.map((item, index) => <button type="button" aria-pressed={index === demo} onClick={() => setDemo(index)} key={item.title}>{item.title}</button>)}</div>
          <div className="field-demo" key={demo}>
            <div className={"field-demo-art field-demo-" + demo} aria-hidden="true">
              {demo === 0 && <><img src={photo("wheat")} alt="" loading="lazy" /><i /><span>Possible defect → inspector review</span></>}
              {demo === 1 && <><img src="/brand/ethereum.svg" alt="" /><div><span>FORWARD</span><strong>0.40 → 0.46 ETH</strong><span>REVERSE</span><strong>0.50 → 0.44 ETH</strong></div></>}
              {demo === 2 && <><div>Quality certificate<hr />Issuer · Report · Expiry</div><i /><BadgeCheck size={55} /></>}
            </div>
            <div><p className="field-kicker">Illustrative demonstration</p><h3>{demos[demo].title}</h3><p>{demos[demo].text}</p><Link className="field-button" to={demos[demo].link}>{demos[demo].action} <ArrowUpRight size={18} /></Link></div>
          </div>
        </div>
      </section>

      <section className="field-close" data-depth>
        <div className="field-backdrop"><img src={photo("field")} alt="" loading="lazy" /></div>
        <div data-reveal><h2>The future of trade<br />starts in the field.</h2><Link className="field-button" viewTransition to="/auctions">Explore the Exchange <ArrowUpRight size={19} /></Link></div>
      </section>
    </main>
    <footer className="field-header field-footer"><Link to="/" aria-label="AgroTrust home"><Brand /></Link><nav aria-label="Footer navigation"><Link to="/auctions">Marketplace</Link><Link to="/quality">Grain Lab</Link><Link to="/certificates">Verify certificate</Link></nav></footer>
  </div>;
}