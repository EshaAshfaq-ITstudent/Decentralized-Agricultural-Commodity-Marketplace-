import { Link } from "react-router-dom";
import { ArrowLeftRight, BadgeCheck, Gavel, Microscope, Wheat } from "lucide-react";
import mark from "./harvest-mark.svg";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className={"harvest-brand" + (compact ? " compact" : "")}><img src={mark} alt="" width="36" height="36" /><span>agrotrust</span></span>;
}

export function Landing() {
  return <div className="harvest-landing">
    <header className="landing-header"><Link to="/" aria-label="AgroTrust home"><Brand /></Link><nav aria-label="Public navigation"><a href="#how-it-works">How it works</a><Link className="primary" to="/overview">Open workspace</Link></nav></header>
    <main id="main-content">
      <section className="landing-hero">
        <div className="landing-hero-copy"><p className="section-kicker">The Harvest Exchange</p><h1>From soil<br />to settlement<span>.</span></h1>
          <p>Trade agricultural commodities with visible bids, clear lot references, and inspection records you can verify.</p>
          <div className="landing-actions"><Link className="primary" to="/auctions">Explore the exchange</Link><a className="secondary" href="#how-it-works">How it works</a></div>
        </div>
        <figure><img src="/wheat-field.jpg" alt="Golden wheat growing in a field" width="1280" height="960" /><figcaption>Wheat in field · Rosendahl</figcaption></figure>
      </section>
      <section className="landing-process" id="how-it-works">
        <div><p className="section-kicker">How it works</p><h2>Grown in trust.<br />Traded with confidence.</h2><p>When prices, lot details, and inspection records live in different places, it’s harder to see what you’re bidding on. Follow the auction and verify the quality record from the same workspace.</p></div>
        <ol>
          <li><Gavel aria-hidden="true"/><div><h3>List a lot or request supply</h3><p>Buyers raise bids in a forward auction. Suppliers compete with lower offers in a reverse auction.</p></div></li>
          <li><Microscope aria-hidden="true"/><div><h3>Assess the grain</h3><p>Compare advisory image models. An authorized inspector decides whether to approve the assessment.</p></div></li>
          <li><BadgeCheck aria-hidden="true"/><div><h3>Verify the outcome</h3><p>Confirmed bids and finalization are recorded on chain. Check the certificate’s issuer and revocation status.</p></div></li>
        </ol>
      </section>
      <section className="landing-categories"><div><p className="section-kicker">Local demo commodities</p><h2>Explore the grain market</h2></div><div className="category-grid">{["Bread wheat","Basmati paddy","Yellow maize"].map(name=><Link to="/auctions" key={name}><Wheat aria-hidden="true"/><strong>{name}</strong><span>View marketplace</span></Link>)}</div></section>
      <section className="landing-close"><div><h2>Follow the next harvest.</h2><p>Explore the live development exchange using test ETH.</p></div><Link className="primary" to="/overview">Open the workspace</Link></section>
    </main>
    <footer className="landing-header"><Link to="/" aria-label="AgroTrust home"><Brand /></Link><Link to="/certificates" className="table-link">Verify a certificate</Link></footer>
  </div>;
}
