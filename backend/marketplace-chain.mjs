import { Contract, JsonRpcProvider, ZeroAddress } from "ethers";

export const LOT_STATUS = ["NONE", "REGISTERED", "LISTED", "RESERVED", "SOLD", "WITHDRAWN"];
export const PARTICIPANT_ROLES = ["FARMER", "BUYER", "INSPECTOR", "WAREHOUSE", "CARRIER", "ARBITRATOR"];
const lower = (value) => String(value).toLowerCase();

/** Translate one parsed Marketplace log into a neutral record used by the API. */
export function describeMarketplaceEvent(event, sender, transactionHash, logIndex, timestamp) {
  const { name, args } = event;
  const base = { sender: lower(sender), transactionHash, logIndex, timestamp };
  switch (name) {
    case "LotRegistered":
      return { ...base, kind: "LOT_REGISTERED", batchId: lower(args.batchId), seller: lower(args.seller),
        cropCode: lower(args.cropCode), quantityKg: Number(args.quantity), grade: Number(args.grade) };
    case "LotVerified":
      return { ...base, kind: "LOT_VERIFIED", batchId: lower(args.batchId), inspector: lower(args.inspector),
        certificateHash: lower(args.certificateHash) };
    case "LotListed":
      return { ...base, kind: "LOT_LISTED", batchId: lower(args.batchId), pricePerKg: Number(args.pricePerUnit) };
    case "LotDelisted":
      return { ...base, kind: "LOT_DELISTED", batchId: lower(args.batchId) };
    case "LotReserved":
      return { ...base, kind: "LOT_RESERVED", batchId: lower(args.batchId), buyer: lower(args.buyer) };
    case "ReservationReleased":
      return { ...base, kind: "RESERVATION_RELEASED", batchId: lower(args.batchId) };
    case "LotSold":
      return { ...base, kind: "LOT_SOLD", batchId: lower(args.batchId), buyer: lower(args.buyer) };
    default:
      return null;
  }
}

export async function connectMarketplace(config, rpc = new JsonRpcProvider(process.env.AGROTRUST_RPC_URL ?? "http://127.0.0.1:8545")) {
  if (config.chainId !== 31337 || (await rpc.getNetwork()).chainId !== 31337n) throw new Error("Expected local Hardhat chain 31337");
  const registryEntry = config.contracts.ParticipantRegistry;
  const marketplaceEntry = config.contracts.Marketplace;
  for (const entry of [registryEntry, marketplaceEntry]) {
    if (!entry?.address || !entry?.abi) throw new Error("Marketplace deployment config is incomplete");
    if (await rpc.getCode(entry.address) === "0x") throw new Error("Deploy the Member 1 contracts first");
  }
  const registry = new Contract(registryEntry.address, registryEntry.abi, rpc);
  const marketplace = new Contract(marketplaceEntry.address, marketplaceEntry.abi, rpc);

  const roleEntries = await Promise.all(PARTICIPANT_ROLES.map(async (name) => [name, lower(await registry[name + "_ROLE"]())]));
  const roleNames = new Map(roleEntries.map(([name, role]) => [role, name]));
  const adminRole = lower(await registry.DEFAULT_ADMIN_ROLE());

  async function confirmed(hash) {
    const receipt = await rpc.getTransactionReceipt(hash);
    return receipt && receipt.status === 1 ? receipt : null;
  }

  async function rolesOf(wallet) {
    const account = lower(wallet);
    const checks = await Promise.all([
      registry.hasRole(adminRole, account),
      ...roleEntries.map(([, role]) => registry.hasRole(role, account)),
    ]);
    const roles = [];
    if (checks[0]) roles.push("ADMIN");
    roleEntries.forEach(([name], index) => { if (checks[index + 1]) roles.push(name); });
    return roles;
  }

  async function lot(batchId) {
    const record = await marketplace.getLot(batchId);
    if (Number(record.status) === 0) return null;
    return { batchId: lower(batchId), seller: lower(record.seller), cropCode: lower(record.cropCode),
      quantityKg: Number(record.quantity), grade: Number(record.grade), verified: record.verified,
      certificateHash: /^0x0+$/.test(record.certificateHash) ? null : lower(record.certificateHash),
      pricePerKg: Number(record.pricePerUnit), reservedFor: record.reservedFor === ZeroAddress ? null : lower(record.reservedFor),
      reservedAt: Number(record.reservedAt), status: LOT_STATUS[Number(record.status)] };
  }

  async function lotEventsFromTransaction(hash) {
    const receipt = await confirmed(hash);
    if (!receipt) return [];
    const block = await rpc.getBlock(receipt.blockNumber);
    return receipt.logs.filter((log) => lower(log.address) === lower(marketplaceEntry.address)).flatMap((log) => {
      const parsed = marketplace.interface.parseLog(log);
      const record = parsed && describeMarketplaceEvent(parsed, receipt.from, receipt.hash, log.index, block?.timestamp ?? 0);
      return record ? [record] : [];
    });
  }

  async function participantEventsFromTransaction(hash) {
    const receipt = await confirmed(hash);
    if (!receipt) return [];
    return receipt.logs.filter((log) => lower(log.address) === lower(registryEntry.address)).flatMap((log) => {
      const parsed = registry.interface.parseLog(log);
      if (parsed?.name !== "ParticipantVerified" && parsed?.name !== "ParticipantRevoked") return [];
      const role = roleNames.get(lower(parsed.args.role)) ?? lower(parsed.args.role);
      return [{ kind: parsed.name === "ParticipantVerified" ? "PARTICIPANT_VERIFIED" : "PARTICIPANT_REVOKED",
        account: lower(parsed.args.account), role, sender: lower(receipt.from), transactionHash: receipt.hash,
        logIndex: log.index }];
    });
  }

  return {
    rolesOf,
    isAdmin: async (wallet) => registry.hasRole(adminRole, lower(wallet)),
    isVerified: async (wallet, roleName) => {
      const role = roleNames.get(roleName);
      return role ? registry.hasRole(role, lower(wallet)) : false;
    },
    lot,
    lotEventsFromTransaction,
    participantEventsFromTransaction,
  };
}
