import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";

export async function connectChain(config) {
  const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) {
    throw new Error("Expected local Hardhat chain 31337");
  }
  const registry = config.contracts.QualityCertificate;
  if (await rpc.getCode(registry.address) === "0x") throw new Error("Deploy local contracts first");
  const contract = new Contract(registry.address, registry.abi, rpc);

  async function certificate(id) {
    const record = await contract.certificates(id);
    if (record.issuer === ZeroAddress) return null;
    return { id: String(id), lotRef: record.lotRef, reportHash: record.reportHash,
      issuer: record.issuer.toLowerCase(), issuedAt: Number(record.issuedAt),
      expiresAt: Number(record.expiresAt), valid: await contract.isValid(id) };
  }

  return {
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
      return issued.length === 1 ? certificate(issued[0].args.id) : null;
    },
    watchBids(notify) {
      for (const kind of ["ForwardAuction", "ReverseAuction"]) {
        const auction = config.contracts[kind];
        const source = new Contract(auction.address, auction.abi, rpc);
        void source.on("BidAccepted", (id, bidder, lot, price, event) => {
          notify({ kind, id: String(id), bidder, lot, price: String(price), transactionHash: event.log.transactionHash });
        }).catch((error) => console.error("Bid subscription failed", error.message));
      }
    },
  };
}
