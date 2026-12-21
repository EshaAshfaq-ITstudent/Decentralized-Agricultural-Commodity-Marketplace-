import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";
import { createBidPoll } from "./bid-poll.mjs";
import { connectEscrow } from "./escrow-chain.mjs";

export async function connectChain(config) {
  const rpc = new JsonRpcProvider(process.env.AGROTRUST_RPC_URL ?? "http://127.0.0.1:8545");
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) {
    throw new Error("Expected local Hardhat chain 31337");
  }
  const registry = config.contracts.QualityCertificate;
  if (await rpc.getCode(registry.address) === "0x") throw new Error("Deploy local contracts first");
  const contract = new Contract(registry.address, registry.abi, rpc);

  async function certificate(id, receiptHash) {
    const record = await contract.certificates(id);
    if (record.issuer === ZeroAddress) return null;
    const transactionHash = receiptHash ?? (await contract.queryFilter(
      contract.filters.CertificateIssued(id), registry.block
    ))[0]?.transactionHash ?? null;
    return { transactionHash, revoked: record.revoked, registry: registry.address, chainId: config.chainId,
      id: String(id), lotRef: record.lotRef, reportHash: record.reportHash,
      issuer: record.issuer.toLowerCase(), issuedAt: Number(record.issuedAt),
      expiresAt: Number(record.expiresAt), valid: await contract.isValid(id) };
  }

  return {
    escrow: connectEscrow(config, rpc),
    isInspector: (wallet) => contract.inspectors(wallet),
    certificate,
    async certificateFromTransaction(hash) {
      const receipt = await rpc.getTransactionReceipt(hash);
      if (!receipt || receipt.status !== 1) return null;
      const issued = receipt.logs.filter((log) => log.address.toLowerCase() === registry.address.toLowerCase())
        .flatMap((log) => {
          const event = contract.interface.parseLog(log);
          return event?.name === "CertificateIssued" ? [event] : [];
        });
      return issued.length === 1 ? certificate(issued[0].args.id, receipt.hash) : null;
    },
    async watchBids(notify) {
      const auctions = new Map(["ForwardAuction", "ReverseAuction"].map((kind) => {
        const { address, abi } = config.contracts[kind];
        return [address.toLowerCase(), { kind, contract: new Contract(address, abi, rpc) }];
      }));
      const first = auctions.values().next().value.contract;
      const bidTopic = first.interface.getEvent("BidAccepted").topicHash;
      const poll = createBidPoll({
        lastBlock: await rpc.getBlockNumber(),
        getHead: () => rpc.getBlockNumber(),
        getEvents: async (fromBlock, toBlock) => {
          const logs = await rpc.getLogs({ address: [...auctions.keys()], topics: [bidTopic], fromBlock, toBlock });
          return logs.sort((left, right) => left.blockNumber - right.blockNumber || left.index - right.index).map((log) => {
            const source = auctions.get(log.address.toLowerCase());
            const { id, bidder, lotRef, price } = source.contract.interface.parseLog(log).args;
            return { kind: source.kind, id: String(id), bidder, lot: lotRef, price: String(price), transactionHash: log.transactionHash };
          });
        },
        publish: notify,
      });
      const timer = setInterval(() => void poll().catch((error) => console.error("Bid poll failed:", error.message)), 1000);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
