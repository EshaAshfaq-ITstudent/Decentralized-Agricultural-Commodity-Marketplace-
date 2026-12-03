import { useEffect, useState, type FormEvent } from "react";
import { Contract, id as hash, ZeroAddress } from "ethers";
import { deployments, readContract, rpc, signer, submitTransaction, wallet, type Deployment, type Listing, type Mode } from "./chain";
import { deadlineFromLatest, localChainTime, parseTotalEth, showTotalEth } from "./local-auction.mjs";

type Row = { id: bigint; listing: Listing; mode: Mode; deployment: Deployment };
type Demo = { reference: string; commodity: string; quantity: string; grade: string; owner: string; participant: string };
type Bid = { wallet: string; price: bigint; lot: string; key: string };
const modes = ["ForwardAuction", "ReverseAuction"] as const;
const statuses = ["Missing", "Open", "Cancelled", "Finalized"];

function status(row: Row, seconds: number) {
  return row.listing.status === 1n && row.listing.closesAt <= BigInt(seconds)
    ? "Awaiting finalization" : statuses[Number(row.listing.status)];
}

export function Auctions() {
  const [config, setConfig] = useState<Awaited<ReturnType<typeof deployments>>>();
  const [demo, setDemo] = useState<Record<string, Demo>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [bids, setBids] = useState<Bid[]>([]);
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [account, setAccount] = useState("");
  const [mode, setMode] = useState<Mode>("ForwardAuction");
  const [tx, setTx] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [seconds, setSeconds] = useState(Math.floor(Date.now() / 1000));

  async function refresh() {
    try {
      const contracts = await deployments();
      const block = await rpc.getBlock("latest");
      if (block) setSeconds((previous) => Math.max(previous, localChainTime(block.timestamp)));
      const listed = await Promise.all(modes.map(async (kind) => {
        const deployment = contracts[kind];
        const contract = readContract(deployment);
        const count: bigint = await contract.auctionCount();
        const result: Row[] = [];
        for (let cursor = count; cursor > 0n && count - cursor < 50n; cursor--) {
          result.push({ id: cursor, listing: await contract.getAuction(cursor), mode: kind, deployment });
        }
        return result;
      }));
      setConfig(contracts);
      setRows(listed.flat());
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    fetch("/agriculture-demo.json").then((response) => response.ok ? response.json() : []).then((entries: Demo[]) => setDemo(Object.fromEntries(entries.map((item) => [hash(item.reference), item])))).catch(() => {});
    const clock = window.setInterval(() => setSeconds((previous) => Math.max(previous + 1, Math.floor(Date.now() / 1000))), 1000);
    let updates: WebSocket;
    let retry: number;
    let stopped = false;
    function connect() {
      updates = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/member-api/bids");
      updates.addEventListener("open", () => void refresh());
      updates.addEventListener("message", () => void refresh());
      updates.addEventListener("close", () => {
        if (!stopped) retry = window.setTimeout(connect, 3000);
      });
    }
    connect();
    const injected = wallet();
    const reset = () => setAccount("");
    injected?.on?.("accountsChanged", reset);
    injected?.on?.("chainChanged", reset);
    return () => {
      window.clearInterval(clock); stopped = true; window.clearTimeout(retry); updates.close();
      injected?.removeListener?.("accountsChanged", reset);
      injected?.removeListener?.("chainChanged", reset);
    };
  }, []);

  const row = rows.find((item) => key(item) === selected);
  useEffect(() => {
    let active = true;
    setBids([]);
    if (row) {
      const contract = readContract(row.deployment);
      contract.queryFilter(contract.filters.BidAccepted(row.id), row.deployment.block).then((logs) => {
        if (!active) return;
        setBids(logs.flatMap((log) => "args" in log
          ? [{ wallet: log.args.bidder, price: log.args.price, lot: log.args.lotRef, key: log.transactionHash + ":" + log.index }] : []));
      }).catch(() => { if (active) setError("Could not read bid history from the local chain."); });
    }
    return () => { active = false; };
  }, [row]);

  function key(item: Row) { return item.mode + "/" + item.id; }
  function text(form: FormData, field: string) { return String(form.get(field) ?? "").trim(); }

  async function write(deployment: Deployment, action: (contract: Contract) => Promise<{ hash: string; wait: () => Promise<unknown> }>) {
    setBusy(true);
    try {
      await submitTransaction(async () => {
        const connected = await signer();
        setAccount(await connected.getAddress());
        return action(new Contract(deployment.address, deployment.abi, connected));
      }, setTx);
      await refresh();
    } finally { setBusy(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config) return;
    const form = new FormData(event.currentTarget);
    void write(config[mode], async (contract) => {
      const block = await rpc.getBlock("latest");
      if (!block) throw new Error("Local chain time is unavailable.");
      return contract.create(hash(text(form, "subject")), deadlineFromLatest(block.timestamp, 60 * Number(text(form, "minutes"))), parseTotalEth(text(form, "price")));
    });
  }

  function participate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!row) return;
    const form = new FormData(event.currentTarget);
    void write(row.deployment, (contract) => row.mode === "ForwardAuction"
      ? contract.bid(row.id, parseTotalEth(text(form, "price")))
      : contract.offer(row.id, parseTotalEth(text(form, "price")), hash(text(form, "lot"))));
  }

  const visible = rows.filter((item) => (filter === "all" || filter === item.mode || filter === status(item, seconds))
    && (key(item) + item.listing.subjectRef + (demo[item.listing.subjectRef]?.commodity ?? "")).toLowerCase().includes(search.trim().toLowerCase()));

  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center gap-3">
      <button className="primary" disabled={busy} onClick={() => {
        signer().then((connected) => connected.getAddress()).then(setAccount).catch((failure) => setError(failure.message));
      }}>{account ? "Wallet " + account.slice(0, 8) : "Connect MetaMask"}</button>
      <button className="secondary" onClick={() => void refresh()}>Refresh chain data</button>
      <span className="muted">Hardhat test network, chain 31337</span>
    </div>
    {error && <p role="alert" className="notice">{error}</p>}
    {tx && <p className="notice break-all" role="status">{tx}</p>}
    <div className="grid gap-4 sm:grid-cols-3">
      {["Open", "Awaiting finalization", "Finalized"].map((state) => <div className="panel" key={state}>
        <p className="muted">{state}</p><strong className="result">{rows.filter((item) => status(item, seconds) === state).length}</strong>
      </div>)}
    </div>
    <section className="panel grid gap-4">
      <h2>Auction catalogue</h2>
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search auctions" placeholder="Search by ID or reference" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select aria-label="Filter auctions" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">All auctions</option><option value="ForwardAuction">Forward</option><option value="ReverseAuction">Reverse</option><option>Open</option><option>Finalized</option>
        </select>
      </div>
      {loading ? <p>Loading local chain...</p> : visible.length === 0 ? <p>No matching auctions.</p> :
        <div className="overflow-x-auto"><table><thead><tr><th>Auction</th><th>Status</th><th>Leading price</th><th>Time left</th></tr></thead>
        <tbody>{visible.map((item) => <tr key={key(item)}>
          <td><button className="table-link" onClick={() => setSelected(key(item))}>{item.mode === "ForwardAuction" ? "Forward" : "Reverse"} #{String(item.id)}</button>{demo[item.listing.subjectRef] && <div className="muted">{demo[item.listing.subjectRef].commodity} | {demo[item.listing.subjectRef].quantity} | {demo[item.listing.subjectRef].grade}</div>}</td>
          <td>{status(item, seconds)}</td><td>{item.listing.leader === ZeroAddress ? "No bids" : showTotalEth(item.listing.leadingPrice)}</td>
          <td>{Math.max(0, Number(item.listing.closesAt) - seconds)}s</td>
        </tr>)}</tbody></table></div>}
      <p className="muted">Showing up to 50 recent auctions per contract.</p>
    </section>
    <form className="panel grid gap-3" onSubmit={create}>
      <h2>Create auction or purchase request</h2>
      <label>Type <select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
        <option value="ForwardAuction">Forward sale</option><option value="ReverseAuction">Reverse purchase request</option>
      </select></label>
      <label>{mode === "ForwardAuction" ? "Lot reference" : "Purchase request reference"} <input required name="subject" maxLength={150} /></label>
      <label>{mode === "ForwardAuction" ? "Minimum" : "Maximum"} total price (ETH) <input required name="price" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,18})?" /></label>
      <label>Duration (minutes) <input required type="number" name="minutes" min="1" max="10080" defaultValue="30" /></label>
      <button className="primary" disabled={!config || busy}>Create on chain</button>
    </form>
    {row && <section className="panel grid gap-4">
      <h2>{row.mode === "ForwardAuction" ? "Forward" : "Reverse"} auction #{String(row.id)}</h2>
      <p className="break-all">{status(row, seconds)}. Reference {row.listing.subjectRef}</p>
      {status(row, seconds) === "Open" && <form className="grid gap-3" onSubmit={participate}>
        <label>Total price (ETH) <input required name="price" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,18})?" /></label>
        {row.mode === "ReverseAuction" && <label>Supplier lot reference <input required name="lot" maxLength={150} /></label>}
        <button className="primary" disabled={busy}>{row.mode === "ForwardAuction" ? "Submit bid" : "Submit offer"}</button>
      </form>}
      {status(row, seconds) === "Awaiting finalization" && <button className="primary" disabled={busy} onClick={() => void write(row.deployment, (contract) => contract.finalize(row.id))}>Finalize on chain</button>}
      {demo[row.listing.subjectRef] && <p className="muted">Demo: {demo[row.listing.subjectRef].owner} and {demo[row.listing.subjectRef].participant}</p>}<h3 className="font-bold">Confirmed bids and offers</h3>
      {bids.length ? <div className="overflow-x-auto"><table><thead><tr><th>Wallet</th><th>Total price</th><th>Lot reference</th></tr></thead><tbody>
        {bids.map((bid) => <tr key={bid.key}><td>{bid.wallet}</td><td>{showTotalEth(bid.price)}</td><td>{bid.lot}</td></tr>)}
      </tbody></table></div> : <p>No confirmed bids.</p>}
    </section>}
  </div>;
}
