import { useEffect, useState, type FormEvent } from "react";
import { Contract, hashMessage, isHexString } from "ethers";
import { deadlineFromLatest } from "./local-auction.mjs";
import { deployments, signer, submitTransaction, wallet } from "./chain";

type Inspection = { id: string; lotRef: string; status: string; inspector?: string; reportHash?: string; certificateId?: string };
type Thread = { id: string; opener: string; counterparty: string; auctionRef: string };
type Message = { id: string; author: string; text: string };
type Certificate = { id: string; lotRef: string; reportHash: string; issuer: string; expiresAt: number; valid: boolean };

export function Workspace() {
  const [session, setSession] = useState("");
  const [account, setAccount] = useState("");
  const [notice, setNotice] = useState("");
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [threadId, setThreadId] = useState("");
  const [certificate, setCertificate] = useState<Certificate>();
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"inspections" | "negotiations" | "verify">("inspections");

  useEffect(() => {
    const provider = wallet();
    const reset = () => { setSession(""); setAccount(""); setInspections([]); setThreads([]); setMessages([]); setThreadId(""); };
    provider?.on?.("accountsChanged", reset);
    provider?.on?.("chainChanged", reset);
    return () => { provider?.removeListener?.("accountsChanged", reset); provider?.removeListener?.("chainChanged", reset); };
  }, []);

  async function request<T>(path: string, method = "GET", body?: object, token = session): Promise<T> {
    const response = await fetch("/member-api" + path, {
      method,
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => null);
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

  return <div className="panel grid gap-4">
    <div className="flex flex-wrap gap-3">
      <button className="secondary" onClick={() => setTab("inspections")}>Inspections</button>
      <button className="secondary" onClick={() => setTab("negotiations")}>Negotiations</button>
      <button className="secondary" onClick={() => setTab("verify")}>Verify certificate</button>
    </div>
    {tab !== "verify" && <div>
      {session ? <p className="muted break-all">Signed in as {account}</p> :
        <button className="primary" disabled={busy} onClick={() => void task(async () => {
          const connected = await signer();
          const walletAddress = await connected.getAddress();
          const { message } = await request<{ message: string }>("/auth/challenge", "POST", { wallet: walletAddress });
          const signature = await connected.signMessage(message);
          const { token } = await request<{ token: string }>("/auth/session", "POST", { wallet: walletAddress, signature });
          setSession(token);
          setAccount(walletAddress);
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
        <p className="break-all"><strong>{item.status}</strong> {item.lotRef}</p>
        {item.status === "REQUESTED" && <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
          const reportHash = text(form, "report");
          const updated = await request<Inspection>("/inspections/" + item.id + "/approve", "POST", { reportHash });
          setInspections((previous) => previous.map((entry) => entry.id === updated.id ? updated : entry));
        })}>
          <label>Inspection report Keccak-256 hash <input required name="report" pattern="0x[0-9a-fA-F]{64}" /></label>
          <button className="primary" disabled={busy}>Approve as inspector</button>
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
        {item.certificateId && <p>Certificate #{item.certificateId}</p>}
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
      <form className="grid gap-2" onSubmit={(event) => submit(event, async (form) => {
        setCertificate(undefined);
        setCertificate(await request("/certificates/" + encodeURIComponent(text(form, "id"))));
      })}>
        <label>Certificate ID <input required name="id" inputMode="numeric" pattern="[1-9][0-9]*" /></label>
        <button className="primary" disabled={busy}>Verify on chain</button>
      </form>
      {certificate && <dl className="notice grid gap-2 break-all">
        <div><dt>Status</dt><dd>{certificate.valid ? "Valid" : "Expired or revoked"}</dd></div>
        <div><dt>Lot</dt><dd>{certificate.lotRef}</dd></div>
        <div><dt>Report hash</dt><dd>{certificate.reportHash}</dd></div>
        <div><dt>Issuer</dt><dd>{certificate.issuer}</dd></div>
        <div><dt>Expires</dt><dd>{new Date(certificate.expiresAt * 1000).toLocaleString()}</dd></div>
      </dl>}
    </>}
    {notice && <p className="notice break-all" role="status">{notice}</p>}
  </div>;
}
