import { Contract, ZeroAddress, getAddress } from "ethers";

export const STATUS = ["None", "Created", "Funded", "Delivered", "Disputed", "Released", "Refunded", "Cancelled", "Resolved"];
const WEEK = 7 * 24 * 3600;

/** Read-only Escrow / DisputeResolution access. Returns null when the deployment predates Member 3 contracts. */
export function connectEscrow(config, rpc) {
  const e = config.contracts.Escrow;
  const d = config.contracts.DisputeResolution;
  if (!e || !d) return null;
  const escrow = new Contract(e.address, e.abi, rpc);
  const disputes = new Contract(d.address, d.abi, rpc);
  const addresses = new Set([e.address.toLowerCase(), d.address.toLowerCase()]);
  const auctions = new Map(["ForwardAuction", "ReverseAuction"].filter((k) => config.contracts[k])
    .map((k) => [config.contracts[k].address.toLowerCase(), new Contract(config.contracts[k].address, config.contracts[k].abi, rpc)]));
  const blockTimes = new Map();

  async function timeOf(blockNumber) {
    if (!blockTimes.has(blockNumber)) blockTimes.set(blockNumber, (await rpc.getBlock(blockNumber)).timestamp);
    return blockTimes.get(blockNumber);
  }
  const now = async () => (await rpc.getBlock("latest")).timestamp;

  async function order(id) {
    let o;
    try { o = await escrow.getOrder(id); } catch { return null; } // OrderNotFound
    let reserve = null;
    const auction = auctions.get(o.source.toLowerCase());
    if (o.source !== ZeroAddress && auction) {
      const limit = (await auction.getAuction(o.sourceId)).priceLimit;
      reserve = limit > 0n ? limit : null;
    }
    return { id: String(id), buyer: o.buyer.toLowerCase(), seller: o.seller.toLowerCase(), price: o.price.toString(), lotRef: o.lotRef,
      source: o.source === ZeroAddress ? null : o.source, sourceId: String(o.sourceId), reserve: reserve === null ? null : reserve.toString(),
      fundingDeadline: Number(o.fundingDeadline), deliveryDeadline: Number(o.deliveryDeadline), acceptanceWindow: Number(o.acceptanceWindow),
      acceptanceDeadline: Number(o.acceptanceDeadline), status: STATUS[Number(o.status)], escrow: e.address, chainId: config.chainId };
  }

  return {
    order,
    async isArbitrator(wallet) { return disputes.arbitrators(getAddress(wallet)); },
    async isAdministrator(wallet) { return (await escrow.administrator()).toLowerCase() === wallet.toLowerCase(); },
    async eventsFromTransaction(hash) {
      const receipt = await rpc.getTransactionReceipt(hash);
      if (!receipt || receipt.status !== 1) return null;
      const out = [];
      for (const log of receipt.logs) {
        if (!addresses.has(log.address.toLowerCase())) continue;
        const source = log.address.toLowerCase() === e.address.toLowerCase() ? escrow : disputes;
        const parsed = source.interface.parseLog(log);
        if (!parsed || parsed.args.orderId === undefined) continue; // config and withdrawal events are not order events
        const a = parsed.args;
        const amount = a.price ?? a.amount ?? (a.buyerAmount !== undefined ? a.buyerAmount + a.sellerAmount : null);
        out.push({ chainId: config.chainId, transactionHash: receipt.hash, logIndex: log.index, contract: source === escrow ? "Escrow" : "DisputeResolution",
          name: parsed.name, orderId: String(a.orderId), actor: receipt.from.toLowerCase(), amount: amount === null ? null : String(amount),
          blockNumber: receipt.blockNumber,
          args: Object.fromEntries(parsed.fragment.inputs.map((input, i) => [input.name, typeof a[i] === "bigint" ? String(a[i]) : a[i]])) });
      }
      return out;
    },
    /** Orders created for this buyer: 7-day order count and cancellation rate (includes the current order). */
    async partyStats(wallet) {
      const logs = await escrow.queryFilter(escrow.filters.EscrowCreated(null, getAddress(wallet)), e.block);
      const head = await now();
      let recent = 0;
      let cancelled = 0;
      for (const log of logs) {
        if (head - (await timeOf(log.blockNumber)) <= WEEK) recent += 1;
        if (Number(await escrow.statusOf(log.args.orderId)) === 7) cancelled += 1;
      }
      return { orders7d: recent, cancelRate: logs.length ? cancelled / logs.length : 0, total: logs.length };
    },
    async hoursCreateToFund(orderId) {
      const [created] = await escrow.queryFilter(escrow.filters.EscrowCreated(orderId), e.block);
      if (!created) return 0;
      const [funded] = await escrow.queryFilter(escrow.filters.EscrowFunded(orderId), e.block);
      const end = funded ? await timeOf(funded.blockNumber) : await now();
      return Math.max(0, (end - (await timeOf(created.blockNumber))) / 3600);
    },
  };
}
