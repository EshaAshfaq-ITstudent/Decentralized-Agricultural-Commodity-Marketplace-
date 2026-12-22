# AgroTrust Member 1: participants, direct marketplace and price outlook

Member 1's contracts, API, UI and price-forecast model are now integrated into the root team applications (`contracts/`, `backend/`, `frontend/`, Prisma schema, deployment seeds and CI). The original standalone apps remain under `member-1/` for reference; the integrated routes use the shared wallet-session auth, Harvest Exchange design system and audit log instead of the standalone JWT/User model.

## Contracts

| Contract | Purpose | Tests |
| --- | --- | --- |
| `contracts/ParticipantRegistry.sol` | OpenZeppelin `AccessControl` registry for Farmer, Buyer, Inspector, Warehouse, Carrier and Arbitrator roles. Only the default admin can verify or revoke a participant. | `test/Member1.t.sol` |
| `contracts/Marketplace.sol` | Whole-lot registration, inspector verification, listing, fixed-price reservation, reservation expiry, and `RESERVER_ROLE` hooks for auction/escrow contracts. | `test/Member1.t.sol` |

`Marketplace` stores quantity as whole kilograms and price as integer token units per kilogram. A listing can only be reserved once; reservations expire after `fundingWindow` seconds and can then be released by anyone. Grant `RESERVER_ROLE` to Member 2's auction contracts and Member 3's escrow contract to enable `reserveFor`, `releaseReservation` and `markSold`.

Root deployment and demo scripts (same conventions as the other modules):

- `frontend/scripts/deploy-marketplace.mjs <repo-root>` deploys `ParticipantRegistry` and `Marketplace` next to `local-deployment.json` and writes `frontend/public/local-marketplace.json` (gitignored).
- `frontend/scripts/seed-marketplace.mjs` grants FARMER to Hardhat account #3, INSPECTOR to #2, BUYER to #4 (admin is #0), registers and verifies the three demo lots and lists them. When the API is reachable it mirrors the chain transactions into the database through the same verified endpoints the UI uses.
- `backend/smoke-marketplace.mjs` exercises the complete flow through the API's chain reader (`backend/marketplace-chain.mjs`): role events, lot guards, verification, listing, atomic reservation, expiry release, reserver hooks and sale.
- The earlier standalone helpers (`scripts/deploy-member1.mjs`, `scripts/verify-member1.mjs`, `scripts/test-marketplace-workflow.mjs`) remain available.

## Backend

`backend/marketplace-chain.mjs` reads `ParticipantRegistry` and `Marketplace` and maps confirmed events. `backend/marketplace-routes.mjs` exposes:

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /participants/me` | wallet session | Roles of the signed-in wallet |
| `GET /participants/:wallet` | public | On-chain roles of any wallet |
| `POST /participants/roles/sync` | wallet session | Audit a confirmed role grant/revoke transaction signed by the admin wallet |
| `GET /marketplace/listings` | public | Search active listings by crop, grade, location, min/max price and page |
| `GET /marketplace/lots/mine` | wallet session | Lots registered by the signed-in seller |
| `GET /marketplace/lots/pending` | wallet session | Unverified lots for the inspector queue |
| `POST /marketplace/lots` | wallet session | Record a confirmed `registerLot` transaction |
| `POST /marketplace/lots/:id/verify` | wallet session | Record a confirmed inspector `verifyLot` transaction |
| `POST /marketplace/listings` | wallet session | Create or update a listing from a confirmed `listLot` transaction |
| `POST /marketplace/listings/:id/reserve` | wallet session | Atomic buyer reservation from a confirmed `reserveFixedPrice` transaction |
| `POST /marketplace/listings/:id/cancel` | wallet session | Delist from a confirmed `delistLot` transaction |
| `POST /marketplace/listings/:id/release` | wallet session | Release an expired reservation from a confirmed `releaseExpired` transaction |
| `POST /marketplace/listings/:id/sold` | wallet session | Mark sold after a confirmed `markSold` transaction from a reserver role |
| `GET /prices/history` | public | Daily price history for crop, market and window |
| `GET /prices/forecast` | public | 7-day forecast proxy; returns `status: "unavailable"` with a message when the ML service or model is unavailable |

All chain writes follow the existing project pattern: the user's AgroTrust in-app wallet signs the transaction, the API verifies the confirmed receipt/logs match the submitted details and wallet, stores the searchable projection and writes an `AuditLog` entry. The API never holds user keys. If `local-marketplace.json` is missing, the server logs a warning and keeps the rest of the API working; marketplace routes return `503` until the contracts are deployed.

Prisma schema additions (`backend/prisma/schema.prisma`, migration `backend/prisma/migrations/20261222000000_member1_marketplace/migration.sql`):

- `CommodityBatch` with unique `lotRef`, unique `batchCode`, unique transaction hashes, seller/crop indexes and quantity/grade checks.
- `Listing` with `ListingStatus` (`ACTIVE`, `RESERVED`, `SOLD`, `CANCELLED`), reservation metadata, and transaction hashes.
- `PriceRecord` with unique `(crop, market, date)` and a `simulated` flag so demo history is never presented as licensed market data.

## Frontend

The integrated React app adds these routes and sidebar entries, styled with the existing Harvest Exchange tokens and `.sc-*` console components:

- `/market` (and `/my-lots`, `/roles` using the same workspace): catalogue search/filter, whole-lot cards, wallet-signed reserve / register / list / delist / verify actions with `ConfirmAction` confirmation dialogs, and participant role lookup/grant/revoke for the registry admin.
- `/my-lots`: farmer lot dashboard plus inspector queue awareness.
- `/roles`: participant registry and admin role management.
- `/prices`: price history and 7-day forecast SVG chart with uncertainty band, data table and a clear simulated-data warning. Forecast failures degrade to history-only with an explanatory message.

These routes use the in-app wallet (`useOwnWallet`, `WalletGate`, `signerOrThrow`) rather than MetaMask or standalone JWT login. Client helpers live in `frontend/src/marketplace.ts`; pages in `DirectMarket.tsx` and `PriceBoard.tsx`; styles in `marketplace.css`.

## Price forecasting

`ml/price/` contains a wheat price forecasting baseline (`train.py`), a FastAPI inference service (`app.py`, default port 8100), its model card and recorded metrics. The committed metrics were produced on simulated data; the naive baseline had lower test MAE than RandomForest/XGBoost (21.4 vs 23.1/24.9), and `beats_naive` is recorded as `false`. Treat the service as decision support only until a licensed dataset is added, and keep the model `.joblib` out of git.

To run the forecast locally:

```bash
cd ml/price
python -m pip install -r requirements.txt
python train.py
uvicorn app:app --port 8100
```

The backend defaults to `http://127.0.0.1:8100`; override with `AGROTRUST_PRICE_URL`. Without a trained model or running service, the Price outlook page still shows recorded history and says the forecast is unavailable.

## Local run

```bash
npm ci
npm ci --prefix frontend
npm ci --prefix backend

npm run build                        # compile contracts
npx hardhat node --hostname 127.0.0.1
node frontend/scripts/deploy-local.mjs .
node frontend/scripts/deploy-marketplace.mjs .
node frontend/scripts/deploy-supplychain.mjs .
node frontend/scripts/seed-marketplace.mjs

# Database: set DATABASE_URL in backend/.env, then from backend/:
(cd backend && npx prisma generate && npx prisma migrate deploy && node --env-file-if-exists=.env seed-prices.mjs)
npm run start --prefix backend
npm run dev --prefix frontend
```

Demo accounts match the other modules: Hardhat #0 registry admin, #2 inspector, #3 farmer, #4 buyer. Import a test private key into the in-app wallet (Wallet page) to act as each participant; never reuse real keys or commit `.env` files.

## Verification

- Root contracts: `npm run build` and `npm test` (42 passing Solidity tests, including 11 in `test/Member1.t.sol`).
- Backend: `npm test --prefix backend` (18 passing, including `marketplace-routes.test.mjs`).
- Frontend: `npm test --prefix frontend` and `npm run build --prefix frontend` (`tsc --noEmit && vite build`).
- Chain integration: `node backend/smoke-marketplace.mjs` against a local Hardhat node, and the CI `integration` job deploys all three contract sets and runs both `smoke-supplychain.mjs` and `smoke-marketplace.mjs`.
- No `.env` files, credentials or model binaries are committed. `ml/price/models/metrics.json` is the only recorded model output.
