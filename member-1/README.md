# AgroTrust - Member 1 workstream

Scope (SRS section 13): ParticipantRegistry + Marketplace contracts, price-forecast ML, farmer dashboard / catalogue / price charts,
users-roles-listings-search backend, database architecture and seed data.

## Branch layout

This branch keeps the team repository's integrated work intact and integrates Member 1 into the root apps:

| Path | Contents |
| --- | --- |
| `contracts/ParticipantRegistry.sol`, `contracts/Marketplace.sol` | Member 1 smart contracts using the shared Hardhat 3 workspace |
| `test/Member1.t.sol` | Solidity tests for roles, lots, listings and reservations |
| `scripts/deploy-member1.mjs`, `scripts/verify-member1.mjs`, `scripts/test-marketplace-workflow.mjs` | Original standalone local deployment, configuration check and end-to-end workflow |
| `frontend/scripts/deploy-marketplace.mjs`, `frontend/scripts/seed-marketplace.mjs` | Team-style local deployment and demo seed (mirrors to the API when reachable) |
| `backend/marketplace-chain.mjs`, `backend/marketplace-routes.mjs`, `backend/smoke-marketplace.mjs`, `backend/seed-prices.mjs` | Integrated Member 1 API, chain reader, chain smoke test and simulated price seed |
| `frontend/src/DirectMarket.tsx`, `frontend/src/PriceBoard.tsx`, `frontend/src/marketplace.ts`, `frontend/src/marketplace.css` | Integrated UI pages/routes `/market`, `/my-lots`, `/roles`, `/prices` |
| `ml/price/` | Wheat price forecast model, FastAPI service, model card and recorded metrics |
| `member-1/backend/`, `member-1/frontend/`, `member-1/docs/ER-member1.md` | Original standalone Member 1 apps and data-model summary, kept for reference |

The standalone `member-1/backend` and `member-1/frontend` apps were built before the team apps were unified. Their functionality is now wired into the root `backend/` (wallet-session auth, confirmed-transaction verification, shared `AuditLog`), root `frontend/` (Harvest Exchange design system and in-app wallet) and root Prisma schema (`CommodityBatch`, `Listing`, `PriceRecord`). See [`docs/development/member-1.md`](../docs/development/member-1.md) for endpoints, routes and run steps. No `.env` files or model binaries are committed.

## Contracts (shared workspace, repo root)

```bash
npm ci
npm run build
npm test
```

Local demo workflow (Hardhat node required):

```bash
npx hardhat node
node scripts/deploy-member1.mjs
node scripts/verify-member1.mjs
node scripts/test-marketplace-workflow.mjs
```

Integration point: after deploying, call `marketplace.grantRole(RESERVER_ROLE, <AuctionAddress>)` (and Escrow) so Member 2/3 contracts can `reserveFor / releaseReservation / markSold`.

## Price forecast ML

```bash
cd ml/price
python -m venv .venv && .venv\Scripts\activate     # Windows
pip install -r requirements.txt
python train.py
uvicorn app:app --port 8100
```

## Standalone Member 1 apps

```bash
cp member-1/.env.example member-1/backend/.env        # local development values; do not commit
echo "VITE_API_URL=http://localhost:4000" > member-1/frontend/.env
docker compose -f member-1/docker-compose.yml up -d   # PostgreSQL (local trust auth, loopback only)

cd member-1/backend && npm install && npx prisma migrate dev --name init && npm run seed && npm run dev      # API :4000

cd member-1/frontend && npm install && npm run dev                                                           # UI :5173
```

Demo logins (seed): `farmer@ / buyer@ / inspector@ / admin@agrotrust.test`, password `Passw0rd!demo`.

## Known gaps

* No real price dataset yet: `train.py` falls back to simulated data, labelled as simulated everywhere. Add a CSV and record its source/licence in `ml/price/MODEL_CARD.md`.
* The integrated API mirrors confirmed on-chain transactions into the database and keeps `registerTx`/`verifyTx`/`listedTx`/`reserveTx` columns; it does not run a background event indexer, so if the API misses a transaction the lot can be mirrored by replaying the action from the wallet.
* On the simulated (random-walk) data the **naive baseline beat RandomForest/XGBoost** (MAE 21.4 vs 23.1). That is expected for a random walk, but with real data you must still show the model beats naive (NFR-09) or report honestly that it does not.
* The original standalone app's JWT login path is intentionally not used by the integrated UI; demo accounts use the shared in-app wallet and Hardhat test keys.
