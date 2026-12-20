import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";

export const SHIPMENT_STATUS = ["NONE", "ASSIGNED", "COLLECTED", "IN_TRANSIT", "DELIVERED", "ACCEPTED", "DISPUTED"];
export const RECEIPT_STATUS = ["NONE", "ACTIVE", "RESERVED", "REDEEMED"];
const lower = (value) => String(value).toLowerCase();

/** Translate one parsed SupplyChain log into the neutral record stored as a CustodyEvent. */
export function describeEvent(event, sender) {
  const { name, args } = event;
  const base = { chainId: String(args.id) };
  switch (name) {
    case "ShipmentCreated": return { ...base, kind: "SHIPMENT_CREATED", actor: lower(sender), counterparty: lower(args.carrier), ref: args.orderRef };
    case "CheckpointRecorded": return { ...base, kind: "CHECKPOINT", detail: SHIPMENT_STATUS[Number(args.status)], actor: lower(args.by), ref: args.checkpointRef };
    case "CustodyProposed": return { ...base, kind: "CUSTODY_PROPOSED", actor: lower(args.from), counterparty: lower(args.to), ref: args.evidenceHash };
    case "CustodyTransferred": {
      const origin = args.from === ZeroAddress;
      return { ...base, kind: "CUSTODY_TRANSFERRED", actor: lower(origin ? args.to : args.from), counterparty: origin ? null : lower(args.to), ref: args.evidenceHash };
    }
    case "DeliverySubmitted": return { ...base, kind: "DELIVERY_SUBMITTED", actor: lower(args.by), ref: args.proofHash };
    case "DeliveryAccepted": return { ...base, kind: "DELIVERY_ACCEPTED", actor: lower(args.buyer) };
    case "DeliveryDisputed": return { ...base, kind: "DELIVERY_DISPUTED", actor: lower(args.buyer), ref: args.reasonHash };
    default: return null;
  }
}

export async function connectSupplyChain(config, rpc = new JsonRpcProvider(process.env.AGROTRUST_RPC_URL ?? "http://127.0.0.1:8545")) {
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337");
  const { WarehouseReceipt: rd, SupplyChain: sd } = config.contracts;
  for (const entry of [rd, sd]) if (await rpc.getCode(entry.address) === "0x") throw new Error("Deploy the supply chain contracts first");
  const receipts = new Contract(rd.address, rd.abi, rpc);
  const supply = new Contract(sd.address, sd.abi, rpc);

  async function confirmed(hash) {
    const receipt = await rpc.getTransactionReceipt(hash);
    return receipt && receipt.status === 1 ? receipt : null;
  }

  async function receipt(id) {
    const r = await receipts.receipts(id);
    if (Number(r.status) === 0) return null;
    return { id: String(id), lotRef: r.lotRef, quantityKg: Number(r.quantityKg), certificateId: String(r.certificateId),
      orderRef: r.orderRef, status: RECEIPT_STATUS[Number(r.status)], issuedAt: Number(r.issuedAt), holder: lower(await receipts.ownerOf(id)) };
  }

  async function shipment(id) {
    const s = await supply.getShipment(id);
    if (Number(s.status) === 0) return null;
    return { id: String(id), orderRef: s.orderRef, lotRef: s.lotRef, receiptId: String(s.receiptId), buyer: lower(s.buyer),
      carrier: lower(s.carrier), custodian: s.custodian === ZeroAddress ? null : lower(s.custodian),
      pendingCustodian: s.pendingCustodian === ZeroAddress ? null : lower(s.pendingCustodian),
      status: SHIPMENT_STATUS[Number(s.status)], proofHash: /^0x0+$/.test(s.proofHash) ? null : s.proofHash };
  }

  async function shipmentHistory(id) {
    const logs = await supply.queryFilter("*", Number(sd.block), "latest");
    const relevant = logs.filter((log) => log.args?.id != null && String(log.args.id) === String(id));
    const blocks = new Map();
    const transactions = new Map();
    const history = [];
    for (const log of relevant) {
      if (!blocks.has(log.blockNumber)) blocks.set(log.blockNumber, rpc.getBlock(log.blockNumber));
      if (!transactions.has(log.transactionHash)) transactions.set(log.transactionHash, rpc.getTransaction(log.transactionHash));
      const [block, tx] = await Promise.all([blocks.get(log.blockNumber), transactions.get(log.transactionHash)]);
      if (!block || !tx) throw new Error("Could not load a confirmed shipment event from the active chain");
      const parsed = supply.interface.parseLog(log);
      const record = parsed && describeEvent(parsed, tx.from);
      if (record) history.push({ ...record, logIndex: log.index, timestamp: block.timestamp, transactionHash: log.transactionHash });
    }
    return history;
  }

  return {
    isManager: (wallet) => receipts.managers(wallet),
    isCarrier: (wallet) => supply.carriers(wallet),
    receipt,
    shipment,
    receiptOfLot: async (lotRef) => String(await receipts.receiptOfLot(lotRef)),
    async receiptFromTransaction(hash) {
      const tx = await confirmed(hash);
      if (!tx) return null;
      const minted = tx.logs.filter((log) => lower(log.address) === lower(rd.address))
        .flatMap((log) => { const e = receipts.interface.parseLog(log); return e?.name === "ReceiptMinted" ? [e] : []; });
      return minted.length === 1 ? receipt(minted[0].args.id) : null;
    },
    async shipmentEventsFromTransaction(hash) {
      const tx = await confirmed(hash);
      if (!tx) return [];
      const block = await rpc.getBlock(tx.blockNumber);
      return tx.logs.filter((log) => lower(log.address) === lower(sd.address)).flatMap((log) => {
        const parsed = supply.interface.parseLog(log);
        const record = parsed && describeEvent(parsed, tx.from);
        return record ? [{ ...record, logIndex: log.index, timestamp: block.timestamp }] : [];
      });
    },
    shipmentHistory,
  };
}
