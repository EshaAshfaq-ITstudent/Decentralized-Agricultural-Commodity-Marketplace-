// In-memory stand-in for the Prisma client, used by unit tests and local dry runs only.
export function fakeDb() {
  const t = { lots: [], moves: [], ships: [], events: [], evidence: [], audit: [] };
  let n = 0;
  const next = () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0");
  const match = (row, where = {}) => Object.entries(where).every(([key, value]) => {
    if (key === "OR") return value.some((clause) => match(row, clause));
    if (value && typeof value === "object" && "gte" in value) return row[key] >= value.gte;
    return row[key] === value;
  });
  const find = (rows, where) => rows.filter((row) => match(row, where));
  const dup = () => Object.assign(new Error("unique"), { code: "P2002" });
  const db = {
    $transaction: async (run) => run(db),
    auditLog: { create: async ({ data }) => { t.audit.push(data); return data; } },
    inventoryLot: {
      create: async ({ data }) => {
        if (t.lots.some((lot) => lot.lotRef === data.lotRef)) throw dup();
        const { movements, ...rest } = data;
        const lot = { id: next(), receiptId: null, receiptTx: null, createdAt: new Date(), ...rest };
        t.lots.push(lot);
        if (movements) t.moves.push({ id: next(), lotId: lot.id, createdAt: new Date(), note: null, ...movements.create });
        return lot;
      },
      findUnique: async ({ where }) => t.lots.find((lot) => match(lot, where)) ?? null,
      findMany: async ({ where }) => find(t.lots, where),
      updateMany: async ({ where, data }) => {
        const rows = find(t.lots, where);
        for (const row of rows) for (const [key, value] of Object.entries(data)) row[key] = value?.decrement ? row[key] - value.decrement : value;
        return { count: rows.length };
      },
    },
    inventoryMovement: {
      create: async ({ data }) => { const row = { id: next(), createdAt: new Date(), ...data }; t.moves.push(row); return row; },
      findFirst: async ({ where }) => find(t.moves, where)[0] ?? null,
      findMany: async ({ where }) => find(t.moves, where),
    },
    shipment: {
      create: async ({ data }) => { const row = { id: next(), createdAt: new Date(), ...data }; t.ships.push(row); return row; },
      findUnique: async ({ where }) => t.ships.find((row) => match(row, where)) ?? null,
      findFirst: async ({ where }) => find(t.ships, where)[0] ?? null,
      findMany: async ({ where }) => find(t.ships, where),
      update: async ({ where, data }) => Object.assign(t.ships.find((row) => match(row, where)), data),
    },
    custodyEvent: {
      createMany: async ({ data }) => {
        for (const row of data) if (!t.events.some((e) => e.transactionHash === row.transactionHash && e.logIndex === row.logIndex)) t.events.push({ id: next(), ...row });
        return { count: data.length };
      },
      findMany: async ({ where }) => find(t.events, where).sort((a, b) => a.createdAt - b.createdAt || a.logIndex - b.logIndex),
    },
    shipmentEvidence: {
      create: async ({ data }) => {
        if (t.evidence.some((e) => e.shipmentId === data.shipmentId && e.hash === data.hash)) throw dup();
        const row = { id: next(), createdAt: new Date(), ...data }; t.evidence.push(row); return row;
      },
      findMany: async ({ where }) => find(t.evidence, where).reverse(),
    },
  };
  return { db, t };
}
