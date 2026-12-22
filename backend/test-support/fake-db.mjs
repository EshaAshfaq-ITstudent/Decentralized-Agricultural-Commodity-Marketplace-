// In-memory stand-in for the Prisma client, used by unit tests and local dry runs only.
export function fakeDb() {
  const t = { lots: [], moves: [], ships: [], events: [], evidence: [], audit: [], batches: [], listings: [], prices: [] };
  let n = 0;
  const next = () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0");
  const match = (row, where = {}) => Object.entries(where).every(([key, value]) => {
    if (key === "OR") return value.some((clause) => match(row, clause));
    if (value && typeof value === "object" && !(value instanceof Date) && !Array.isArray(value)) {
      if ("gte" in value && !(row[key] >= value.gte)) return false;
      if ("lte" in value && !(row[key] <= value.lte)) return false;
      if ("contains" in value) {
        const left = String(row[key] ?? "").toLowerCase(), right = String(value.contains).toLowerCase();
        if (!left.includes(right)) return false;
      }
      if ("in" in value && !value.in.includes(row[key])) return false;
      return true;
    }
    return row[key] === value;
  });
  const find = (rows, where) => rows.filter((row) => match(row, where));
  const dup = () => Object.assign(new Error("unique"), { code: "P2002" });
  const sorted = (rows, orderBy) => {
    if (!orderBy) return [...rows];
    const [[key, direction]] = Object.entries(orderBy);
    return [...rows].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (direction === "desc" ? -1 : 1));
  };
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
      findMany: async ({ where } = {}) => find(t.lots, where),
      updateMany: async ({ where, data }) => {
        const rows = find(t.lots, where);
        for (const row of rows) for (const [key, value] of Object.entries(data)) row[key] = value?.decrement ? row[key] - value.decrement : value;
        return { count: rows.length };
      },
    },
    inventoryMovement: {
      create: async ({ data }) => { const row = { id: next(), createdAt: new Date(), ...data }; t.moves.push(row); return row; },
      findFirst: async ({ where }) => find(t.moves, where)[0] ?? null,
      findMany: async ({ where } = {}) => find(t.moves, where),
    },
    shipment: {
      create: async ({ data }) => { const row = { id: next(), createdAt: new Date(), ...data }; t.ships.push(row); return row; },
      findUnique: async ({ where }) => t.ships.find((row) => match(row, where)) ?? null,
      findFirst: async ({ where }) => find(t.ships, where)[0] ?? null,
      findMany: async ({ where } = {}) => find(t.ships, where),
      update: async ({ where, data }) => Object.assign(t.ships.find((row) => match(row, where)), data),
    },
    custodyEvent: {
      createMany: async ({ data }) => {
        for (const row of data) if (!t.events.some((e) => e.transactionHash === row.transactionHash && e.logIndex === row.logIndex)) t.events.push({ id: next(), ...row });
        return { count: data.length };
      },
      findMany: async ({ where } = {}) => find(t.events, where).sort((a, b) => a.createdAt - b.createdAt || a.logIndex - b.logIndex),
    },
    shipmentEvidence: {
      create: async ({ data }) => {
        if (t.evidence.some((e) => e.shipmentId === data.shipmentId && e.hash === data.hash)) throw dup();
        const row = { id: next(), createdAt: new Date(), ...data }; t.evidence.push(row); return row;
      },
      findMany: async ({ where } = {}) => find(t.evidence, where).reverse(),
    },
    commodityBatch: {
      create: async ({ data }) => {
        if (t.batches.some((row) => row.lotRef === data.lotRef || row.batchCode === data.batchCode || row.registerTx === data.registerTx)) throw dup();
        if (data.verifyTx && t.batches.some((row) => row.verifyTx === data.verifyTx)) throw dup();
        const row = { id: next(), verified: false, certificateHash: null, verifyTx: null, createdAt: new Date(), updatedAt: new Date(), ...data };
        t.batches.push(row);
        return row;
      },
      findUnique: async ({ where }) => t.batches.find((row) => match(row, where)) ?? null,
      findFirst: async ({ where }) => t.batches.find((row) => match(row, where)) ?? null,
      findMany: async ({ where, include, orderBy, take } = {}) => {
        const rows = sorted(find(t.batches, where), orderBy);
        const slice = take ? rows.slice(0, take) : rows;
        return include?.listings ? slice.map((row) => ({ ...row, listings: t.listings.filter((l) => l.batchId === row.id) })) : slice;
      },
      update: async ({ where, data }) => {
        const row = t.batches.find((item) => match(item, where));
        if (data.verifyTx && t.batches.some((item) => item !== row && item.verifyTx === data.verifyTx)) throw dup();
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    },
    listing: {
      create: async ({ data }) => {
        const row = { id: next(), status: "ACTIVE", reservedBy: null, reservedAt: null, reserveTx: null, cancelTx: null, createdAt: new Date(), updatedAt: new Date(), ...data };
        t.listings.push(row);
        return row;
      },
      findUnique: async ({ where }) => t.listings.find((row) => match(row, where)) ?? null,
      findFirst: async ({ where }) => t.listings.find((row) => match(row, where)) ?? null,
      count: async ({ where } = {}) => findListings(where).length,
      findMany: async ({ where, include, orderBy, skip = 0, take } = {}) => {
        const rows = sorted(findListings(where), orderBy).slice(skip, take ? skip + take : undefined);
        return include?.batch ? rows.map((row) => ({ ...row, batch: t.batches.find((batch) => batch.id === row.batchId) })) : rows;
      },
      update: async ({ where, data }) => {
        const row = t.listings.find((item) => match(item, where));
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
      updateMany: async ({ where, data }) => {
        const rows = find(t.listings, where);
        for (const row of rows) Object.assign(row, data, { updatedAt: new Date() });
        return { count: rows.length };
      },
    },
    priceRecord: {
      findMany: async ({ where, orderBy, take } = {}) => {
        const rows = sorted(find(t.prices, where), orderBy);
        return take ? rows.slice(0, take) : rows;
      },
    },
  };
  function findListings(where = {}) {
    const { batch: batchWhere, ...rest } = where;
    return find(t.listings, rest).filter((row) => !batchWhere || match(t.batches.find((batch) => batch.id === row.batchId) ?? {}, batchWhere));
  }
  return { db, t };
}
