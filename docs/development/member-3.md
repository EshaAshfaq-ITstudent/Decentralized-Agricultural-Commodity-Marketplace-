# Member 3 handover: escrow, disputes, payments and risk

Built on top of Esha's main branch. It follows the existing conventions: native test-ETH in wei, Solidity-native tests, Express + Prisma backend with wallet sessions, React + Vite frontend. No new npm dependencies.

## Contracts (`contracts/`)
| Contract | Role |
|---|---|
| `Escrow.sol` | Creates an order from a **finalized** forward or reverse auction (creator and leader mapped to seller and buyer by auction type), or from an administrator-approved fixed-price order. Buyer funds the exact price. Settlement credits balances and people pull them with `withdraw()`, so a contract that rejects ETH can never block another order. |
| `DisputeResolution.sol` | Buyer or seller opens a dispute (freezes ordinary settlement and timeouts), parties add evidence hashes, an authorized arbitrator who is not a party records a split that must equal the locked price. Unresolved disputes stay frozen. |

Order states: `Created -> Funded -> Delivered -> Released`; `Funded -> Refunded` (no delivery by the deadline); `Created -> Cancelled`; `Funded/Delivered -> Disputed -> Resolved`.
Windows (funding 2 days, delivery 14 days, acceptance 3 days) are set by the administrator within 1 minute to 90 days and copied into each order when it is created.

Security: checks-effects-interactions, reentrancy guard on `withdraw`, no `receive()` so stray ETH is rejected, exact-amount funding, one order per auction (`orderBySource`), balance always covers `totalHeld`, only the configured dispute contract can freeze or settle, only trusted auction contracts can create orders, only the administrator configures roles.

## Deployment
`frontend/scripts/deploy-local.mjs` now also deploys `Escrow` and `DisputeResolution`, trusts both auction contracts and sets the dispute resolver. Then:
- `node scripts/authorize-member3.mjs arbitrator <wallet>` allows an arbitrator.
- `node scripts/authorize-member3.mjs reporter <wallet>` allows a delivery reporter (Member 4's logistics contract or a service wallet). Reporting only opens the buyer's acceptance window. It never releases funds.
- `node scripts/advance-time.mjs <seconds>` moves the local chain clock to demonstrate timeouts.

## Backend (`backend/member3.mjs`, `backend/escrow-chain.mjs`)
All routes need a wallet session. Chain data is the source of truth. The database keeps only off-chain evidence, payment-event history, risk results and the audit log.
| Route | Who | Purpose |
|---|---|---|
| `GET /escrow/orders/:id` | buyer, seller, reviewer | On-chain order |
| `POST /payments/events` | buyer, seller, reviewer | Record escrow events from a confirmed transaction (deduplicated by chain, hash and log index) |
| `GET /payments/events?orderId=` | buyer, seller, reviewer | Payment history |
| `GET /invoices/:orderId` | buyer, seller, reviewer | Invoice built from the confirmed order (funded orders only) |
| `POST /disputes/:orderId/evidence` | buyer, seller | Upload JPEG, PNG, WebP or PDF up to 5 MB. Returns the Keccak-256 hash that goes on-chain |
| `GET /disputes/:orderId/evidence`, `GET /disputes/evidence/:id/file` | buyer, seller, reviewer | List and download. The file is rechecked against its hash |
| `POST /risk/assess` | reviewer | Builds features from chain data and calls the risk service |
| `GET /risk/assessments`, `POST /risk/assessments/:id/review` | reviewer | Review queue. A decision changes only the review fields |
| `GET /audit` | reviewer | Audit trail |

A reviewer is an authorized arbitrator or the Escrow administrator. Apply the migration with `npx prisma migrate deploy` and `npx prisma generate` in `backend/`. Set `AGROTRUST_RISK_URL` if the risk service is not on `http://127.0.0.1:8003`.

## Frontend
Pages: **Payments** (`/payments`), **Disputes** (`/disputes`), **Invoice** (`/invoices/:orderId`), **Risk review** (`/risk`). Every transaction goes through the existing confirmation dialog and `submitTransaction`.
The pages are live. A chain clock polls the latest block and the pending block time, so countdowns match the time the next transaction will be stamped with (this stays correct after `advance-time.mjs`). Lists, balances and charts refresh whenever a new block arrives, and the Risk page refreshes every 5 seconds.
- **Payments:** animated KPI cards (held in escrow, ready to withdraw, open orders, action needed, disputes, completed volume), an orders-by-status donut, a live activity feed, filter tabs with counts, search and sorting. Each order shows a lifecycle stepper, a next-action banner with a live countdown and progress bar, and on-chain history. Reporters and arbitrators can switch to **All orders** because they are not buyer or seller.
- **Disputes:** a case list (the arbitration queue for arbitrators), drag-and-drop evidence upload with preview, evidence thumbnails, a case timeline, and an arbitrator decision panel with a split slider, exact ETH input and live buyer/seller split bar.
- **Risk review:** KPI cards, risk gauge, score trend, score histogram, risk-band donut, input bars against the simulated baseline, review queue and audit timeline.
- **Invoice:** printable invoice with a status stamp, QR reference and confirmed transactions.
Charts are plain SVG, so there are no new dependencies. Colours come from the app's theme variables, so light and dark themes both work, and animations stop when the system asks for reduced motion.
Wallets: any browser wallet is detected (EIP-6963) and the network is switched or added automatically. To lock the app to one wallet, set `VITE_AGROTRUST_WALLET` to its name (for example `Trust Wallet`) or its EIP-6963 id in `frontend/.env.local`. All other wallets, including MetaMask, are then ignored.

## Risk service (`ml/transaction-risk`)
`pip install -r requirements.txt && python train.py && uvicorn api:app --port 8003`. See `MODEL_CARD.md` for data, results and limits. Results are simulated.

## Checked
Solidity tests (11 existing + 30 new) pass with the repo's Hardhat. Backend tests (existing + 10 new) pass. Risk service tests pass. Frontend type-checks, builds and its view logic has unit tests. A full order, dispute and withdrawal flow was run on a local Hardhat node and read back through the backend chain reader.
The four pages were also mounted in a simulated browser (jsdom) against a real local chain, the real backend routes and the real risk service, and driven through funding, delivery, acceptance, withdrawal, evidence upload, dispute opening and the arbitrator's split with a scripted wallet.
**Not checked:** the pages were not viewed in a real browser with a real wallet extension, so visual layout is unreviewed. The Prisma migration was written by hand and not applied to a live PostgreSQL database.

## Open integration points
1. Member 1's participant registry is not on main. Buyer and seller eligibility is not checked on-chain, and arbitrators are managed by the administrator, as inspectors are in `QualityCertificate`. If the registry lands, `Escrow` can query it in `_create`.
2. Member 4's logistics contract must be authorized with `setDeliveryReporter`.
3. The arbitrator's ruling is stored on-chain as a hash of the written ruling. The text itself is not stored by the platform.
