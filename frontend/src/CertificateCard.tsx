import { Brand } from "./Landing";
import { useEffect, useState } from "react";
import { BadgeCheck, Printer } from "lucide-react";
import QRCode from "qrcode";

export type Certificate = { id: string; lotRef: string; reportHash: string; issuer: string; issuedAt: number; expiresAt: number; valid: boolean; revoked?: boolean; transactionHash?: string; registry?: string; chainId?: number };

export function CertificateCard({ certificate }: { certificate: Certificate }) {
  const verification = new URL("/certificates/" + encodeURIComponent(certificate.id), location.origin).href;
  const [qr, setQr] = useState("");
  useEffect(() => {
    let live = true;
    setQr("");
    void QRCode.toDataURL(verification, { width: 168, margin: 2 }).then((value) => {
      if (live) setQr(value);
    }).catch(() => {});
    return () => { live = false; };
  }, [verification]);
  return <article className="certificate-print panel grid gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid gap-3"><Brand /><h2>Quality certificate #{certificate.id}</h2></div>
      <button className="secondary no-print inline-flex items-center gap-2" onClick={() => window.print()}><Printer size={17} /> Print certificate</button>
    </div>
    <dl className="certificate-meta grid gap-3 break-all">
      <div><dt>Verification status</dt><dd>{certificate.revoked ? "Revoked" : certificate.valid ? <span className="verified-mark"><BadgeCheck size={20} aria-hidden="true"/> Valid</span> : certificate.expiresAt * 1000 <= Date.now() ? "Expired" : "Invalid"}</dd></div>
      <div><dt>Lot reference</dt><dd>{certificate.lotRef}</dd></div>
      <div><dt>Report hash</dt><dd>{certificate.reportHash}</dd></div>
      <div><dt>Issuing wallet</dt><dd>{certificate.issuer}</dd></div>
      <div><dt>Issued</dt><dd>{new Date(certificate.issuedAt * 1000).toLocaleString()}</dd></div>
      <div><dt>Expires</dt><dd>{new Date(certificate.expiresAt * 1000).toLocaleString()}</dd></div>
      <div><dt>Issuance transaction</dt><dd>{certificate.transactionHash ?? "Unavailable"}</dd></div>
      {certificate.registry && <div><dt>Registry | local chain {certificate.chainId}</dt><dd>{certificate.registry}</dd></div>}
    </dl>
    <div className="flex flex-wrap items-center gap-4">
      {qr && <img src={qr} alt="QR code for this certificate's verification page" width="168" height="168" />}
      <div><a className="table-link break-all" href={verification}>{verification}</a><p className="muted">This local verification address works on this computer.</p></div>
    </div>
  </article>;
}
