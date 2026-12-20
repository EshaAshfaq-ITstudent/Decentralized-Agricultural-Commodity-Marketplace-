# Member 4: warehouse, supply chain and deployment

Scope from SRS section 13: WarehouseReceipt and SupplyChain contracts, delivery delay prediction, warehouse / shipment tracking / QR passport frontend, and inventory / shipment / custody / QR backend. Docker deployment is intentionally excluded; run the existing local services directly. Nothing here changes a contract, route or table owned by another member. The few edits to shared files are listed at the end.

## Requirement traceability
| Requirement | Implementation | Evidence |
| --- | --- | --- |
| FR-28 inventory reconciles with deposits and withdrawals | `InventoryLot` + `InventoryMovement`, `POST /inventory/deposits`, atomic `POST /inventory/:id/withdrawals`, `GET /inventory/:id/ledger` (`reconciled`) | backend tests: over-withdrawal rejected, ledger reconciles |
| FR-29 unique tokenized receipt for a verified lot; second active receipt rejected | `contracts/WarehouseReceipt.sol` `mint` requires a valid, matching `QualityCertificate`; one receipt per lot ever | Solidity tests: `testSecondReceiptForSameLotIsRejectedEvenAfterRedemption`, certificate mismatch / expiry / revocation |
| FR-30 reserve and transfer under trading rules; no double reservation | `reserve`, `release`, ERC-721 transfers only while Active | Solidity tests |
| FR-31 redeem on withdrawal; redeemed receipt cannot be reused | `redeem`; `SupplyChain.collect` redeems automatically | Solidity tests, live smoke |
| FR-33 unfunded orders cannot be dispatched | `createShipment` checks `IEscrowStatus.isFunded` and a receipt reserved for that order | `testUnfundedOrMismatchedOrDuplicateShipmentsAreRejected` |
| FR-34 invalid state transitions rejected | ordered state machine in `SupplyChain.sol` | `testOnlyAssignedCarrierCollectsAndTransitionsAreOrdered` |
| FR-35 unrelated wallets cannot confirm custody | two-step `proposeCustody` / `acceptCustody` | `testCustodyTransferNeedsBothParties` |
| FR-36 QR passport without private data | public `GET /passport/:lotRef`, page `/passport/:lotRef` | backend test asserts no wallet, location, quantity or file leaks |
| FR-37 proof of delivery hash, tamper detectable | `PUT /shipments/:id/proof` (magic-byte checked), `submitDelivery(hash)`, `GET /shipments/:id/proof/verify` | backend test edits stored bytes and gets `tampered: true` |
| FR-38 buyer accepts or disputes | `acceptDelivery` / `disputeDelivery`, `isDeliveryAccepted(orderRef)` for Escrow | Solidity tests |
| FR-39 delay prediction with timestamp and limitations | `ml/delivery-delay`, `POST /predict/delivery`, automatic shipment forecast and manual warehouse what-if estimate | 8 Python tests, [model card](../../ml/delivery-delay/MODEL_CARD.md) |
| FR-40 shipment route and lifecycle visibility | Shipment map shows Assigned, Collected, In transit, Delivered and Accepted; checkpoint counts come from confirmed chain events | Projected animation is explicitly not GPS |
| FR-12 wallet, no keys collected | in-app wallet (`agroWallet.ts`), no extension | see below |
| NFR-04 retries never duplicate | `CustodyEvent` unique on (transaction hash, log index); `createMany skipDuplicates`; shipment unique per order | backend idempotency test |
| NFR-08 auditability | `AuditLog` row per write | `audit()` in `supply-routes.mjs` |
| NFR-07 reproducibility | Pinned dependencies and idempotent seed script | below |

## Contracts
`WarehouseReceipt(admin, certificateRegistry)` is a self-contained ERC-721-compatible receipt. OpenZeppelin is not used so the existing offline Hardhat build is unchanged; the surface implemented is `balanceOf`, `ownerOf`, `approve`, `getApproved`, `setApprovalForAll`, `isApprovedForAll`, `transferFrom`, `safeTransferFrom` and ERC-165. Roles: immutable `administrator`, `managers` (mint, redeem) and `operators` (trusted contracts such as SupplyChain: reserve, release, redeem). Quantity is whole kilograms. A receipt is a platform claim, not legal title.

`SupplyChain(admin, receipts, escrowStatus)`: Assigned -> Collected -> InTransit -> Delivered -> Accepted | Disputed. Events: `ShipmentCreated`, `CheckpointRecorded`, `CustodyProposed`, `CustodyTransferred`, `DeliverySubmitted`, `DeliveryAccepted`, `DeliveryDisputed`, `CarrierUpdated`.

**Integration points for other members**
- Member 3 (Escrow) must expose `isFunded(bytes32 orderRef) returns (bool)`; `SupplyChain` is constructed with its address. Until then `contracts/mocks/MockEscrowStatus.sol` (anyone can flag funded) is deployed on the **local chain only**. Escrow should release funds only when `SupplyChain.isDeliveryAccepted(orderRef)` is true. A disputed delivery is terminal in this module; resolution belongs to DisputeResolution.
- Member 2: receipts use the existing `QualityCertificate.certificates(id)` and `isValid(id)`. Seeded lot references equal Member 2's demo auction references, so a passport matches its auction.
- Member 1 (Marketplace) should call `reserve(receiptId, orderRef)` through an authorized operator when an order is created.

## Wallet (no MetaMask)
`frontend/src/agroWallet.ts` is an in-app wallet. The private key is generated or imported in the browser, stored only as an encrypted keystore (scrypt + AES, password chosen by the user), unlocked into memory, auto-locked after 15 idle minutes, and never sent to the server. The API only receives the signed sign-in message and the transactions go straight to the node. Reloading the page locks the wallet (the key is deliberately not kept in storage). The KDF cost is interactive-level and the wallet is for test tokens only. In `vite dev` the Wallet page offers "Local test role", which imports one of Hardhat's public accounts (stripped from production builds); the local faucet tops up from Hardhat account 0 on chain 31337 only. Member 2's pages still use MetaMask; the header shows the matching wallet control on each side. Whether the whole app should move to this wallet is a team decision.

## Backend API (all under `/member-api` in the browser)
| Method and path | Access |
| --- | --- |
| `GET /inventory`, `GET /inventory/:id/ledger` | manager sees all, depositor sees own |
| `POST /inventory/deposits`, `POST /inventory/:id/withdrawals`, `POST /inventory/:id/receipt` | warehouse manager (on-chain `managers`) |
| `GET /shipments`, `GET /shipments/:id` | buyer, carrier, custodian or manager (others get 404) |
| `POST /shipments`, `POST /shipments/:id/sync` | record a confirmed transaction (idempotent) |
| `PUT/GET /shipments/:id/proof`, `GET /shipments/:id/proof/verify` | parties only; PDF/JPEG/PNG/WebP up to 5 MiB, content sniffed |
| `GET /passport/:lotRef` | public, rate limited (60 per minute per IP) |
| `POST /predict/delivery` | authenticated proxy to the ML service, reports `503` when unavailable |

Roles come from the contracts (`managers`, `carriers`), never from the database. The API stores only references and records confirmed transactions; the chain stays authoritative for receipt and shipment state.

## Delay estimates
The selected shipment automatically receives an advisory forecast using its recorded lot weight and creation time. Distance (420 km), carrier history (0.25 delay rate / 120 trips), road quality (fair) and weather (clear) are explicit assumptions; no manual action is needed on Shipments.

Opening a lot in Warehouse shows a separate **What-if delay estimate** form. Its button runs a forecast only when clicked. The lot weight is prefilled (model range 0.1-60 tonnes), and distance (1-3000 km), planned dispatch time, carrier delay rate (0-1), carrier trips (0-100000), road quality and weather severity can be changed to compare scenarios. The result is not persisted and changes no inventory, receipt or shipment state. The tree spread is not a calibrated confidence interval; the model is trained on simulated trips.

## Run it (Windows, project on drive D:)
```powershell
D:
git clone https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-.git AgroTrust
cd D:\AgroTrust
git checkout -b member-4/supply-chain-warehouse
# apply the delivered patch (see the hand-off message), then:
npm ci
npm ci --prefix frontend
npm ci --prefix backend
npm run build
npm test                                     # 30 Solidity tests (11 existing + 19 new)
```
Terminal 1, local chain: `npx hardhat node --hostname 127.0.0.1`

Terminal 2, deploy and seed demo data:
```powershell
node frontend/scripts/deploy-local.mjs .      # skip if Member 2's deployment file already exists
node frontend/scripts/deploy-supplychain.mjs .
```
Terminal 3, delivery model and service:
```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r ml/delivery-delay/requirements-api.txt
.venv\Scripts\python.exe ml/delivery-delay/train.py .artifacts/delivery
$env:AGROTRUST_DELIVERY_MODEL = (Resolve-Path .artifacts/delivery/delivery-model.json).Path
.venv\Scripts\python.exe -m uvicorn api:app --app-dir ml/delivery-delay --host 127.0.0.1 --port 8001
```
Terminal 4, backend (needs the PostgreSQL from Member 2's setup and `backend/.env` with `DATABASE_URL`):
```powershell
cd backend
npm exec -- prisma generate
npm run db:deploy
npm start
```
Then, from the repository root, `node frontend/scripts/seed-supplychain.mjs` (idempotent; it also mirrors the demo records into the database through the API), and `npm run dev --prefix frontend -- --port 5174` to open http://127.0.0.1:5174. Go to **My wallet**, choose **Local test role** and import "Warehouse manager" (then "Carrier", "Buyer" and "Farmer" in other browser profiles) to walk through the flow.

### Restarting the existing seeded demo
The current local demo uses `frontend/public/local-deployment-demo-fresh.json` and `frontend/public/local-supplychain-demo-fresh.json`, PostgreSQL on `127.0.0.1:5432`, Hardhat on `127.0.0.1:8545`, the API on port `3001`, the delivery model on `8001`, and Vite on `5174`. Keep the existing Hardhat node running to preserve its chain state. In separate PowerShell terminals, restart only services that are stopped:

```powershell
# Backend terminal
Set-Location D:\AgroTrust
$env:AGROTRUST_DEPLOYMENT = (Resolve-Path .\frontend\public\local-deployment-demo-fresh.json).Path
$env:AGROTRUST_SUPPLYCHAIN = (Resolve-Path .\frontend\public\local-supplychain-demo-fresh.json).Path
$env:AGROTRUST_DELIVERY_URL = "http://127.0.0.1:8001"
$env:AGROTRUST_UI_ORIGIN = "http://127.0.0.1:5174"
Set-Location D:\AgroTrust\backend
npm start
```

```powershell
# Delivery model terminal
Set-Location D:\AgroTrust
if (!(Test-Path -LiteralPath .\.venv\Scripts\python.exe)) { python -m venv .venv }
.\.venv\Scripts\python.exe -m pip install -r ml\delivery-delay\requirements-api.txt
$env:AGROTRUST_DELIVERY_MODEL = (Resolve-Path .\.artifacts\delivery\delivery-model.json).Path
.\.venv\Scripts\python.exe -m uvicorn api:app --app-dir ml/delivery-delay --host 127.0.0.1 --port 8001
```

```powershell
# Frontend terminal
Set-Location D:\AgroTrust\frontend
$env:VITE_AGROTRUST_DEPLOYMENT = "/local-deployment-demo-fresh.json"
$env:VITE_AGROTRUST_SUPPLYCHAIN = "/local-supplychain-demo-fresh.json"
npm run dev -- --host 127.0.0.1 --port 5174
```

The backend reads `backend/.env` for its database connection. Do not restart Hardhat as part of an ordinary app restart: doing so erases the in-memory chain while leaving old deployment manifests. A deliberately fresh chain needs new deployment manifests and a separate demo database schema. The grain-quality model artifact is not present in this checkout, so its optional prediction service cannot start until that artifact is supplied.

## Verification record
- **Solidity:** 30 tests passed (11 existing + 19 new).
- **Backend:** 12 tests passed.
- **Frontend:** 3 tests passed; production build and type check successful.
- **Delivery ML:** 8 Python tests passed. Model training and API health/prediction endpoints verified successfully using simulated data.
- **PostgreSQL and Prisma:** All five migrations applied successfully to an isolated local demo database; the existing `agrotrust` database was left untouched.
- **Local deployment:** Deployed the auction, quality, warehouse receipt and supply chain contracts to a local Hardhat chain (chain ID 31337). The local escrow implementation is a mock.
- **Browser integration:** Verified warehouse inventory, shipment tracking, custody transfer, delivery proof upload and hash verification, buyer acceptance, and QR passport using separate local test wallets.
- **Database verification:** Confirmed 3 inventory lots, 3 inventory movements, 2 shipments and 10 audit log entries in the isolated demo database.
- **Git checks:** `git diff --check` passed. Confirmed local environment files, deployment manifests and generated ML artifacts are ignored by Git.
- **Not tested:** GitHub Actions workflows have not been executed manually.

## Limitations
- The delivery model is trained on simulated data; its metrics do not represent real-world delivery accuracy.
- The delay prediction is advisory, not a guaranteed delivery estimate.
- The route map displays the shipment lifecycle and a projected animation, not live GPS tracking; the checkpoint count comes from confirmed events.
- The local deployment uses a mock escrow status contract, not a completed live integration with Member 3's escrow contract.
- Unlocking the wallet requires re-entering the password after every page reload by design.
- Passport QR links use the local origin.
- Proof files are stored in PostgreSQL with a 5 MiB upload limit; production would require controlled object storage.

## Integration changes to files owned by other members
`backend/app.mjs` (register the routes, 3 lines), `backend/server.mjs` (optional supply chain manifest and four environment overrides), `backend/chain.mjs` (`AGROTRUST_RPC_URL`), `backend/prisma/schema.prisma` (new models only), `frontend/src/main.tsx` (nav group, routes, header wallet control, **default theme changed from system to dark** as requested by the supervisor), `frontend/index.html` (same default), `.gitignore`, `README.md`.
