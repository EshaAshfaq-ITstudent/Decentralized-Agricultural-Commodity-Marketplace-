import { Link, useParams } from "react-router-dom";
import { CertificateCard, type Certificate } from "./CertificateCard";
import { readSession, saveSession } from "./session";
import { useEffect, useState, type FormEvent } from "react";
import { Contract, hashMessage, isHexString } from "ethers";
import { deadlineFromLatest } from "./local-auction.mjs";
import { deployments, signer, submitTransaction, wallet } from "./chain";

type Inspection = { id: string; lotRef: string; status: string; requester: string; inspector?: string;
  reportHash?: string; certificateId?: string; remarks?: string; evidenceMime?: string;
  prediction?: { label: string; damage_score: number; model_version: string; review_required?: boolean } };
type Thread = { id: string; opener: string; counterparty: string; auctionRef: string };
type Message = { id: string; author: string; text: string };

export function Workspace({ view: tab }: { view: "inspections" | "negotiations" | "verify" }) {
  const [saved, setSaved] = useState(readSession);
  const session = saved?.token ?? "";
  const account = saved?.account ?? "";
  const { certificateId } = useParams();
  const [evidence, setEvidence] = useState<{ inspection: string; url: string }>();
  const [notice, setNotice] = useState("");
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [threadId, setThreadId] = useState("");
  const [certificate, setCertificate] = useState<Certificate>();
  const [busy, setBusy] = useState(false);


  useEffect(() => {
    const provider = wallet();
    const reset = () => { saveSession(); setSaved(undefined); setInspections([]); setThreads([]); setMessages([]); setThreadId(""); };
    provider?.on?.("accountsChanged", reset);
    provider?.on?.("chainChanged", reset);
    return () => { provider?.removeListener?.("accountsChanged", reset); provider?.removeListener?.("chainChanged", reset); };
  }, []);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => { saveSession(); setSaved(undefined); }, Math.max(0, saved.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [saved]);

  useEffect(() => () => { if (evidence) URL.revokeObjectURL(evidence.url); }, [evidence]);

  useEffect(() => {
    if (!certificateId) return;
    let active = true;
    setBusy(true);
    void request<Certificate>("/certificates/" + encodeURIComponent(certificateId))
      .then((result) => { if (active) setCertificate(result); })
      .catch((error) => { if (active) setNotice(error.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [certificateId]);

  async function request<T>(path: string, method = "GET", body?: object, token = session): Promise<T> {
    const response = await fetch("/member-api" + path, {
      method,
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => null);
    if (response.status === 401 && token) { saveSession(); setSaved(undefined); }
    if (!response.ok || !result) throw new Error(result?.error || "Member 2 API unavailable.");
    return result as T;
  }

  async function task(run: () => Promise<void>) {
    setNotice("");
    setBusy(true);
    try { await run(); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>, run: (form: FormData) => Promise<void>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void task(() => run(form));
  }
  const text = (form: FormData, name: string) => String(form.get(name) || "").trim();
  const ref = (input: string) => isHexString(input, 32) ? input : hashMessage(input);

  async function issue(item: Inspection, minutes: number) {
    if (!item.reportHash) throw new Error("Approve a report before issuing.");
    const local = await deployments();
    const walletSigner = await signer();
    const block = await walletSigner.provider.getBlock("latest");
    if (!block) throw new Error("Could not read chain time.");
    const registry = new Contract(local.QualityCertificate.address, local.QualityCertificate.abi, walletSigner);
    let confirmedHash = "";
    await submitTransaction(async () => {
      const tx = await registry.issue(item.lotRef, item.reportHash, deadlineFromLatest(block.timestamp, minutes * 60));
      return { hash: tx.hash, wait: async () => {
        const receipt = await tx.wait();
        confirmedHash = receipt.hash;
        return receipt;
      } };
    }, setNotice);
    if (confirmedHash) {
      try {
        const updated = await request<Inspection>("/inspections/" + item.id + "/certificate", "POST", { transactionHash: confirmedHash });
        setInspections((previous) => previous.map((entry) => entry.id === updated.id ? updated : entry));
      } catch (error) {
        throw new Error("Certificate confirmed. Record transaction " + confirmedHash + " using the inspection form. " + String(error));
      }
    }
  }

  return <div className={"panel grid gap-4" + (tab === "verify" ? " verification-workspace" : "")}>
    {tab !== "verify" && <div>
      {session ? <div className="flex flex-wrap items-center gap-3"><p className="muted break-all">Signed in as {account}</p><button className="secondary" onClick={() => { saveSession(); setSaved(undefined); setInspections([]); setThreads([]); setMessages([]); setThreadId(""); }}>Clear session</button></div> :
        <button className="primary" disabled={busy} onClick={() => void task(async () => {
          const connected = await signer();
          const walletAddress = await connected.getAddress();
          const { message } = await request<{ message: string }>("/auth/challenge", "POST", { wallet: walletAddress });
          const signature = await connected.signMessage(message);
          const { token, expiresIn } = await request<{ token: string; expiresIn: number }>("/auth/session", "POST", { wallet: walletAddress, signature });
          const current = { token, account: walletAddress, expiresAt: Date.now() + expiresIn * 1000 };
          saveSession(current);
          setSaved(current);
        })}>Sign in with MetaMask</button>}
    </div>}
    {tab === "inspections" && session && <>
      <div className="flex flex-wrap gap-3">
        <button className="secondary" disabled={busy} onClick={() => void task(async () => setInspections(await request("/inspections")))}>My requests</button>
        <button className="secondary" disabled={busy} onClick={() => void task(async () => setInspections(await request("/inspections?queue=true")))}>Inspector queue</button>
      </div>
      <form className="grid gap-3" onSubmit={(event) => submit(event, async (form) => {
        const item = await request<Inspection>("/inspections", "POST", { lotRef: text(form, "lot") });
        setInspections((previous) => [item, ...previous]);
      })}>
        <label>Lot reference (bytes32) <input required name="lot" pattern="0x[0-9a-fA-F]{64}" /></label>
        <button disabled={busy} className="primary">Request inspection</button>
      </form>
      {inspections.map((item) => <article className="notice grid gap-3" key={item.id}>
        <p className="break-all"><span className="status-pill">{item.status}</span> {item.lotRef}</p>
        {item.remarks && <p className="break-words">Inspector remarks: {item.remarks}</p>}
        {item.prediction && <p>Advisory: {item.prediction.label} ? {(item.prediction.damage_score * 100).toFixed(1)}% damage score ? {item.prediction.model_version}{item.prediction.review_required ? " ? Manual review recommended" : ""}</p>}
        {item.evidenceMime && <button className="secondary justify-self-start" disabled={busy} onClick={() => void task(async () => {
          const response = await fetch("/member-api/inspections/" + item.id + "/evidence", { headers: { Authorization: "Bearer " + session } });
          if (!response.ok) throw new Error("Inspection evidence could not be loaded.");
          setEvidence({ inspection: item.id, url: URL.createObjectURL(await response.blob()) });
        })}>View image evidence</button>}
        {evidence?.inspection === item.id && <img src={evidence.url} alt="Wheat image evidence for this inspection" className="max-h-48 object-contain rounded-lg bg-white" />}
        {item.status === "REQUESTED" && item.requester.toLowerCase() === account.toLowerCase() && <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
          const file = form.get("image");
          if (!(file instanceof File) || !file.size || file.size > 5 * 1024 * 1024) throw new Error("Choose an image up to 5 MiB.");
          const response = await fetch("/member-api/inspections/" + item.id + "/evidence", { method: "PUT",
            headers: { Authorization: "Bearer " + session, "Content-Type": file.type }, body: file });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Unable to save evidence.");
          setInspections((previous) => previous.map((entry) => entry.id === item.id ? result : entry));
        })}><label>Wheat image evidence <input required name="image" type="file" accept="image/jpeg,image/png,image/webp" /></label>
          <button className="secondary justify-self-start" disabled={busy}>Save evidence and analyze</button></form>}
        {item.status === "REQUESTED" && <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
          const reportHash = text(form, "report");
          const reject = text(form, "decision") === "reject";
          const updated = await request<Inspection>("/inspections/" + item.id + (reject ? "/reject" : "/approve"), "POST", { reportHash, remarks: text(form, "remarks") });
          setInspections((previous) => previous.map((entry) => entry.id === updated.id ? updated : entry));
        })}>
          <label>Decision <select name="decision"><option value="approve">Approve</option><option value="reject">Reject</option></select></label>
          <label>Inspection report Keccak-256 hash <input name="report" pattern="0x[0-9a-fA-F]{64}" /></label>
          <label>Inspector remarks <textarea name="remarks" maxLength={1000} /></label>
          <p className="muted">Approval requires a report hash. Rejection requires remarks.</p>
          <button className="primary" disabled={busy}>Record inspector decision</button>
        </form>}
        {item.status === "APPROVED" && item.inspector?.toLowerCase() === account.toLowerCase() && <>
          <form className="grid gap-2" onSubmit={(event) => submit(event, (form) => issue(item, Number(text(form, "minutes"))))}>
            <label>Certificate validity (minutes) <input required type="number" min="1" max="525600" name="minutes" defaultValue="1440" /></label>
            <button className="primary" disabled={busy}>Issue certificate on chain</button>
          </form>
          <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
            const updated = await request<Inspection>("/inspections/" + item.id + "/certificate", "POST", { transactionHash: text(form, "hash") });
            setInspections((previous) => previous.map((entry) => entry.id === updated.id ? updated : entry));
          })}>
            <label>Existing confirmed transaction <input required name="hash" pattern="0x[0-9a-fA-F]{64}" /></label>
            <button className="secondary" disabled={busy}>Record certificate transaction</button>
          </form>
        </>}
        {item.certificateId && <Link className="table-link" to={"/certificates/" + item.certificateId}>Certificate #{item.certificateId}</Link>}
      </article>)}
    </>}
    {tab === "negotiations" && session && <>
      <button className="secondary" disabled={busy} onClick={() => void task(async () => setThreads(await request("/negotiations")))}>Load my negotiations</button>
      <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
        const thread = await request<Thread>("/negotiations", "POST", { counterparty: text(form, "party"), auctionRef: ref(text(form, "auction")) });
        setThreads((previous) => [thread, ...previous]);
      })}>
        <label>Counterparty wallet <input required name="party" pattern="0x[0-9a-fA-F]{40}" /></label>
        <label>Auction reference <input required name="auction" /></label>
        <button className="primary" disabled={busy}>Start negotiation</button>
      </form>
      {threads.map((thread) => <button className="secondary break-all text-left" key={thread.id} disabled={busy} onClick={() => void task(async () => {
        setMessages(await request("/negotiations/" + thread.id + "/messages"));
        setThreadId(thread.id);
      })}>{thread.counterparty.toLowerCase() === account.toLowerCase() ? thread.opener : thread.counterparty} | {thread.auctionRef}</button>)}
      {threadId && <>
        {messages.map((message) => <p className="notice break-all" key={message.id}><strong>{message.author.slice(0, 10)}</strong> {message.text}</p>)}
        <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
          const message = await request<Message>("/negotiations/" + threadId + "/messages", "POST", { text: text(form, "message") });
          setMessages((previous) => [message, ...previous]);
        })}>
          <label>Message <input required name="message" maxLength={2000} /></label>
          <button className="primary" disabled={busy}>Send</button>
        </form>
      </>}
    </>}
    {tab === "verify" && <>
      <form className="grid gap-2 no-print" onSubmit={(event) => submit(event, async (form) => {
        setCertificate(undefined);
        setCertificate(await request("/certificates/" + encodeURIComponent(text(form, "id"))));
      })}>
        <label>Certificate ID <input required name="id" defaultValue={certificateId} inputMode="numeric" pattern="[1-9][0-9]*" /></label>
        <button className="primary" disabled={busy}>Verify on chain</button>
      </form>
      {busy && <p className="no-print" role="status">Reading certificate registry...</p>}
      {certificate && <CertificateCard certificate={certificate} />}
    </>}
    {notice && <p className="notice break-all" role="status">{notice}</p>}
  </div>;
}
