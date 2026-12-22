# AgroTrust Member 1 workstream

Marketplace and participants, price forecasting, and the Member 1 data model. Work is collected on a dedicated branch so it can be reviewed without changing the integrated Member 2/3/4 flows on `main`.

## Contracts

| Contract | Purpose | Tests |
| --- | --- | --- |
| `contracts/ParticipantRegistry.sol` | OpenZeppelin `AccessControl` registry for Farmer, Buyer, Inspector, Warehouse, Carrier and Arbitrator roles. Only the default admin can verify or revoke a participant. | `test/Member1.t.sol` |
| `contracts/Marketplace.sol` | Whole-lot registration, inspector verification, listing, fixed-price reservation, reservation expiry, and `RESERVER_ROLE` hooks for auction/escrow contracts. | `test/Member1.t.sol` |

`Marketplace` stores quantity as whole kilograms and price as integer token units per kilogram. A listing can only be reserved once; reservations expire after `fundingWindow` seconds and can then be released by anyone. Grant `RESERVER_ROLE` to Member 2's auction contracts and Member 3's escrow contract to enable `reserveFor`, `releaseReservation` and `markSold`.

Deployment scripts:

- `scripts/deploy-member1.mjs` deploys the registry and marketplace to a local Hardhat node and writes `deployments/localhost.json`.
- `scripts/verify-member1.mjs` checks admin roles, registry link and funding window.
- `scripts/test-marketplace-workflow.mjs` runs the full verified-farmer -> inspector -> listing -> buyer reservation flow on a local node.

## Price forecasting

`ml/price/` contains a wheat price forecasting baseline (`train.py`), a FastAPI inference service (`app.py`), its model card and the recorded metrics. The committed metrics were produced on simulated data; the naive baseline had lower test MAE than RandomForest/XGBoost (21.4 vs 23.1/24.9), and `beats_naive` is recorded as `false`. Treat the service as decision support only until a licensed dataset is added.

## Standalone backend and frontend

`member-1/backend` (Express + Prisma + JWT) and `member-1/frontend` (React + Vite + Tailwind) implement roles, wallet linking by signature, lots, listings/search, atomic reservation, price history/forecast charts and the farmer dashboard. They were built as a standalone Member 1 app before the team apps were unified and are kept in `member-1/` for folder-by-folder integration.

Integration note: the root `backend/` uses wallet-session auth and already has an `AuditLog` model used by Members 3/4, and the root `frontend/` is the Harvest Exchange workspace. Merging these modules therefore requires agreeing the auth model, renaming or merging `AuditLog`, and restyling the pages into the team UI. Those decisions are intentionally left for the team rather than changing shared `main` behaviour on this branch.

## Verification on this branch

- Root contracts: `npm run build` succeeded and `npm test` reported 42 passing Solidity tests, including 11 in `test/Member1.t.sol`.
- No `.env` files, credentials or model binaries are committed. `ml/price/models/metrics.json` is the only recorded model output.
