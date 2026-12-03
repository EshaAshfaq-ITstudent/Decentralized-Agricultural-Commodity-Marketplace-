import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Auctions } from "./Auctions";
import { QualityUpload } from "./QualityUpload";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <header className="masthead"><div className="shell flex flex-wrap items-center justify-between gap-3 py-5">
      <strong className="brand">AgroTrust</strong><nav aria-label="Workspace"><a href="#auctions">Auctions</a><a href="#quality">Quality assessment</a></nav>
    </div></header>
    <main className="shell py-10 sm:py-14"><section id="auctions" className="mb-14"><h1 className="mb-6">Trading workspace</h1><Auctions /></section><section id="quality">
      <h1 className="mb-3">Wheat quality assessment</h1>
      <p className="intro mb-8">Upload a photo of one wheat kernel for a preliminary quality prediction.</p>
      <QualityUpload />
    </section></main>
  </StrictMode>,
);
