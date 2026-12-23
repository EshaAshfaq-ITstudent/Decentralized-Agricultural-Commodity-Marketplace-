# AgroTrust Member 2 integration handover

Trading and Quality Intelligence. December 4, 2026.

## Scope and ownership

The local member module contains forward sales, reverse procurement, wallet activity, wallet-authenticated negotiations, advisory wheat predictions, inspection evidence and decisions, and blockchain certificates. The routed workspace from PR #25 is implemented. Production integrations, independent ML validation, and interactive MetaMask sign-off remain open.

| Location | Responsibility |
| --- | --- |
| frontend/src | React routes, wallet connection, auction reads and transactions, inspection and certificate views |
| backend/app.mjs and backend/chain.mjs | Express, permission and status checks, chain reconciliation, bid events |
| backend/prisma | PostgreSQL schema and migrations |
| ml/grain-quality | Feature preparation, saved logistic serving model, evaluation, upload policy |
| sibling agrotrust-contracts | Solidity interfaces, tests, and build artifacts |
| sibling agrotrust-cnn | CNN training, evaluation and local checkpoint |
| scripts/Start-AgroTrust.ps1 | Development service orchestration and readiness |

## Data contracts

Confirmed on-chain state is authoritative for auction outcomes. ForwardAuction uses create, bid and finalize. ReverseAuction uses create, offer and finalize. Both expose getAuction, auctionCount and accepted bid events. Contract prices are total integer wei, presented as test ETH. The subject or lot reference is bytes32. Production ownership and quantity information must come through catalogue integration. Demo commodity metadata is explicitly labelled.

QualityCertificate exposes inspectors, setInspector, issue, revoke, isValid and certificates. Backend records an issuance only after matching a confirmed event to the approved lot and report. Public lookup returns live validity, revocation flag, issuer, registry, report hash and issuance transaction. The report hash anchors external evidence.

PostgreSQL owns Inspection, Negotiation and Message. Inspection progresses REQUESTED to APPROVED or REJECTED, and APPROVED to CERTIFIED. It holds optional evidence, advisory inference and decision remarks. Negotiation holds the two participants and auction reference. Message belongs to a negotiation and records sender and content. Auction winners and bids are never duplicated as database truth.

| Method and path | Access and purpose |
| --- | --- |
| POST /auth/challenge, POST /auth/session | One-use signed wallet challenge and expiring bearer |
| GET/POST /inspections | Wallet-owned inspection list and request creation. Inspector queue uses the inspector permission. |
| PUT/GET /inspections/:id/evidence | Owner can upload to an open request. Owner or authorized inspector can read. |
| POST /inspections/:id/approve, /reject | Authorized inspector decision, with approval hash or rejection remarks |
| POST /inspections/:id/certificate | Authorized inspector, after matching an on-chain issuance receipt |
| GET /certificates/:id | Public certificate verification |
| GET/POST /negotiations, GET/POST /negotiations/:id/messages | Authenticated threads and participant-only messages |
| POST /predict | Express authenticated image proxy. FastAPI also serves multipart POST /predict and GET /health. |
| GET /health and WS /bids | Backend readiness marker and live accepted bid events |

Vite proxies the backend at /member-api and FastAPI at /quality-api. WebSocket reconnect triggers a fresh chain read and the UI also polls. Production reorg handling and durable replay are pending.

## Model and rollout

WheatVision v1 is attributed to Shinde et al. and distributed under CC BY 4.0. Archive fingerprints and source-stem grouping are verified. Keep the unchanged saved wheatvision-logreg-v1 weights and rgb-pad24-v1 preprocessing. The advisory review range 0.275 to 0.725 was picked on inner grouped validation. The outer holdout has 837 images and 267 damaged kernels. Logistic accuracy was 73.7%, damage precision 56.6%, damage recall 75.3%, macro F1 0.719 and 66 damaged images classified healthy. The offline CNN achieved 80.4%, 62.8%, 94.4%, 0.796 and 15 respectively. At the selected logistic review setting, 28 damaged images remained outside review on the healthy side. Inspection authority is always human. Production CNN rollout requires independent lots and devices, review capacity, parity testing, a rollback artifact and team approval.

Dataset: https://data.mendeley.com/datasets/bx27hg9vwd/1

## Team interfaces

Marketplace supplies canonical auction/lot IDs, eligibility, metadata, units and ownership. Escrow consumes the finalized winner, exact wei price and immutable auction ID after agreed confirmation depth. Warehouse supplies custody and inspection handoff. Logistics consumes the settled shipment reference. Team authentication must replace local bearer sessions for production. Agree certificate registry address and origin, report retention policy, confirmations/reorg recovery and durable event replay before deployment.

## Install, run and demo

Use Node 24, Python 3.14, PostgreSQL 18 and local Hardhat chain 31337. Install locked npm dependencies in frontend, backend and the sibling contracts checkout. Build Hardhat there. Generate Prisma Client and run migrations from backend. Set DATABASE_URL only in backend/.env. The startup script uses AGROTRUST_MODEL for the ignored model artifact, PYTHONPATH for the existing Python libraries, AGROTRUST_DEPLOYMENT for the backend deployment file, AGROTRUST_UI_ORIGIN for allowed WebSocket connections, and VITE_AGROTRUST_DEPLOYMENT for the frontend deployment URL. Environment files, credentials, datasets and model artifacts stay local.

On this laptop, open this existing checkout and run:

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -IsolatedDemo -OpenBrowser

The first isolated start uses -IsolatedDemo -DeployMissing. The separate manifest and PostgreSQL schema protect the previous records when the old in-memory chain cannot be recovered. The app uses the usual local ports. Ordinary startup still refuses a missing recorded deployment. The launcher will not overwrite an existing deployment file. A fresh Hardhat instance cannot recover yesterday's chain history.

1. Open http://127.0.0.1:5174/ and inspect live auction counts.
2. Open /auctions and /reverse. Connect MetaMask to 127.0.0.1:8545, chain 31337, using two development-only funded wallets. Create a sale, switch wallets and bid. Create a reverse request, switch wallets and offer a lower price.
3. Open /activity for confirmed wallet events and /negotiations for participant-only messages.
4. Open /quality, upload a single-kernel JPEG, and review its version, score and advisory state. FastAPI docs are at http://127.0.0.1:8000/docs.
5. In /inspections request inspection, attach evidence and have an authorized inspector approve or reject with remarks. After approval, issue a certificate on chain and verify it at /certificates/<id>. Use the printable certificate and QR on the local host.
6. Run frontend and backend npm tests and the frontend build. Run the Python test suite and Solidity tests. Use review-auctions.mjs, smoke.mjs and smoke-evidence.mjs for local integration. For the isolated profile, set AGROTRUST_DEPLOYMENT to the absolute path of frontend/public/local-deployment-demo.json and AGROTRUST_UI_ORIGIN to http://127.0.0.1:5174 before running them.

Interactive extension signing and the OS print dialog need a person with local wallet access. A QR containing loopback works on this computer. Isolated schema records are tied to their demo chain and should not be promoted to production.

## Security decisions

Patch the existing tmp pin to 0.2.7 on the review branch stacked on contracts PR #6. The Hardhat Zod and Prisma CLI deepmerge dependency findings require compatible upstream upgrades. Keep services loopback-only and restrict evidence retrieval. Current-tree credential pattern checks and GitGuardian support the review, but do not establish full secret-history coverage.

## Final delivery references

See [traceability](member-2-traceability.md) and the [ten-minute demo and release order](member-2-final-demo.md). The optional model is enabled with AGROTRUST_CNN_MODEL and accessed with POST /predict?compare=true. The default and the inspection evidence link keep logistic regression. The evaluation route is /model-evaluation. The experimental CNN always requires manual review.

## Contract events and verification record

The auction contracts emit AuctionCreated, BidAccepted, AuctionCancelled and AuctionFinalized. The registry emits InspectorUpdated, CertificateIssued and CertificateRevoked. Use chain ID, registry or auction address, transaction hash and log index to identify chain events. Index cancellation and finalization from confirmed logs, and re-read getAuction to resolve the authoritative current state. The same numeric IDs on another deployment are separate records.

Final delivery PR #28 stacks on #27. Final reruns passed 11 Solidity, 6 Python, 3 backend and 3 frontend tests. Production frontend and Hardhat builds succeeded. Live smoke covered both finalized auction types, participant-only negotiations, evidence and decisions, confirmed issuance, advisory prediction and WebSocket delivery. The browser rendered the same-image comparison, model evaluation, mobile marketplace and certificate QR. Manual MetaMask approval/rejection and OS printing remain unexecuted.

## Tracked folder inventory

Generated files, secret environment files, weights and dataset archives are excluded. These branch inventories distinguish application, contracts and CNN worktrees.

### Application

```text
.github/workflows/member2-backend.yml
.github/workflows/quality.yml
.gitignore
README.md
backend/app.mjs
backend/app.test.mjs
backend/bid-poll.mjs
backend/bid-poll.test.mjs
backend/chain.mjs
backend/package-lock.json
backend/package.json
backend/prisma/migrations/20261203000000_initial/migration.sql
backend/prisma/migrations/20261203010000_inspection_evidence/migration.sql
backend/prisma/migrations/migration_lock.toml
backend/prisma/schema.prisma
backend/server.mjs
backend/smoke-evidence.mjs
backend/smoke.mjs
docs/development/member-2-auctions.md
docs/development/member-2-backend.md
docs/development/member-2-final-demo.md
docs/development/member-2-handover.md
docs/development/member-2-local-review.md
docs/development/member-2-quality.md
docs/development/member-2-traceability.md
docs/development/member-2-workspace-sprint.md
frontend/index.html
frontend/package-lock.json
frontend/package.json
frontend/public/agriculture-demo.json
frontend/public/model-evaluation/cnn-evaluation.json
frontend/public/model-evaluation/cnn-training-curves.png
frontend/public/model-evaluation/holdout-confusion-comparison.png
frontend/public/model-evaluation/logistic-review-evaluation.json
frontend/public/wheat-field.jpg
frontend/scripts/authorize-local.mjs
frontend/scripts/countdown.test.mjs
frontend/scripts/deploy-local.mjs
frontend/scripts/fund-local-wallets.mjs
frontend/scripts/local-auction.test.mjs
frontend/scripts/review-auctions.mjs
frontend/scripts/seed-agriculture.mjs
frontend/scripts/smoke-local.mjs
frontend/src/Auctions.tsx
frontend/src/CertificateCard.tsx
frontend/src/ConfirmAction.tsx
frontend/src/ModelEvaluation.tsx
frontend/src/QualityUpload.tsx
frontend/src/Workspace.tsx
frontend/src/chain.ts
frontend/src/countdown.d.mts
frontend/src/countdown.mjs
frontend/src/local-auction.d.mts
frontend/src/local-auction.mjs
frontend/src/main.tsx
frontend/src/session.ts
frontend/src/style.css
frontend/src/vite-env.d.ts
frontend/tsconfig.json
frontend/vite.config.ts
ml/grain-quality/README.md
ml/grain-quality/api.py
ml/grain-quality/baseline.py
ml/grain-quality/evaluate_review.py
ml/grain-quality/experimental_cnn.py
ml/grain-quality/export_model.py
ml/grain-quality/image_features.py
ml/grain-quality/requirements-api.txt
ml/grain-quality/requirements.txt
ml/grain-quality/review_policy.py
ml/grain-quality/test_api.py
ml/grain-quality/test_review_policy.py
ml/grain-quality/upload_limit.py
scripts/Start-AgroTrust.ps1
```

### Contracts

```text
.github/workflows/contracts.yml
.gitignore
README.md
contracts/Auction.sol
contracts/ForwardAuction.sol
contracts/QualityCertificate.sol
contracts/ReverseAuction.sol
docs/contracts.md
docs/development/member-2.md
hardhat.config.ts
package-lock.json
package.json
test/Auction.t.sol
test/QualityCertificate.t.sol
test/TestBase.sol
```

### CNN training

```text
.github/workflows/quality.yml
.gitignore
README.md
docs/development/member-2-quality.md
frontend/index.html
frontend/package-lock.json
frontend/package.json
frontend/src/QualityUpload.tsx
frontend/src/main.tsx
frontend/src/style.css
frontend/src/vite-env.d.ts
frontend/tsconfig.json
frontend/vite.config.ts
ml/grain-quality/CNN.md
ml/grain-quality/README.md
ml/grain-quality/api.py
ml/grain-quality/baseline.py
ml/grain-quality/export_model.py
ml/grain-quality/image_features.py
ml/grain-quality/requirements-api.txt
ml/grain-quality/requirements-cnn.txt
ml/grain-quality/requirements.txt
ml/grain-quality/test_api.py
ml/grain-quality/train_cnn.py
```

Cross-stack merge check: a simulated merge of the app delivery and the Hardhat patch found an add/add conflict in the root .gitignore. Preserve the union of both sets of exclusions at the first cross-stack conflict and rerun the ignored credential and artifact checks. The simulated merge with the CNN training branch was clean. No merge was applied.
