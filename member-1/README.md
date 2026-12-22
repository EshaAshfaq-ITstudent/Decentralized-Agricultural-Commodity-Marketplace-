# AgroTrust - Member 1 workstream

Scope (SRS section 13): ParticipantRegistry + Marketplace contracts, price-forecast ML, farmer dashboard / catalogue / price charts,
users-roles-listings-search backend, database architecture and seed data.

## Branch layout

This branch keeps the team repository's integrated work intact and adds Member 1's work beside it:

| Path | Contents |
| --- | --- |
| `contracts/ParticipantRegistry.sol`, `contracts/Marketplace.sol` | Member 1 smart contracts using the shared Hardhat 3 workspace |
| `test/Member1.t.sol` | Solidity tests for roles, lots, listings and reservations |
| `scripts/deploy-member1.mjs`, `scripts/verify-member1.mjs`, `scripts/test-marketplace-workflow.mjs` | Local deployment, configuration check and end-to-end farmer-to-buyer workflow |
| `deployments/localhost.json` | Deployment record from the local Hardhat node |
| `ml/price/` | Wheat price forecast model, FastAPI service, model card and recorded metrics |
| `member-1/backend/` | Standalone Member 1 API (Express + Prisma) |
| `member-1/frontend/` | Standalone Member 1 UI (React + Vite + Tailwind) |
| `member-1/docs/ER-member1.md` | Member 1 data-model summary |

The standalone `member-1/backend` and `member-1/frontend` apps were built before the team apps were unified. They are kept untouched here for review and folder-by-folder integration; they are not yet wired into the root `backend/` and `frontend/` apps or the root Prisma schema. No `.env` files or model binaries are committed.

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
uvicorn app:app --port 8000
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

* The standalone backend/frontend have not yet been merged into the team's root apps (different auth model, Prisma `AuditLog` already exists for Members 3/4, and the team UI has its own design system).
* No real price dataset yet: `train.py` falls back to simulated data, labelled as simulated everywhere. Add a CSV and record its source/licence in `ml/price/MODEL_CARD.md`.
* Backend <-> chain sync (event indexer) is not in Member 1's scope; `Listing`/`CommodityBatch` have no `txHash` columns yet - add them when the indexer interface is agreed.
* Standalone backend tests are not written yet (`npm test` is a placeholder); add supertest cases for T01 (unauthorized role, concurrent reserve).
* Admin approval UI (calls `PATCH /auth/users/:id/verify` and `registry.verifyParticipant`) is not built; use curl/Postman for now.
* On the simulated (random-walk) data the **naive baseline beat RandomForest/XGBoost** (MAE 21.4 vs 23.1). That is expected for a random walk, but with real data you must still show the model beats naive (NFR-09) or report honestly that it does not.
