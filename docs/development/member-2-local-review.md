# Member 2 functional review

## Sprint inventory

| Issues | Branch | Commit | PR | Delivered |
| --- | --- | --- | --- | --- |
| #1-#4 | member-2/1-trading-contracts | 1168060 | #6 | Shared Hardhat, auctions and certificate registry |
| #5 | member-2/5-grain-quality | 0d2736f | #7 | WheatVision baseline and group-disjoint holdout |
| #8 | member-2/8-quality-prediction | 6414daa | #12 | FastAPI model export/serving, validation and React upload |
| #9 | member-2/9-local-auctions | 0092c27 | #13 | Browser wallet integration, auction catalogue and local deployment |
| #10 | member-2/10-grain-cnn | 5bf8cc5 | #14 | CNN training, source-grouped evaluation and local plots/checkpoint |
| #11 | member-2/11-inspection-backend | 630b720 | #15 | Express, PostgreSQL, inspection, verification, negotiation and live bidding |

At review start the nine issues above were open and assigned to Esha Ashfaq. The six PRs were open and their reported GitHub checks succeeded. Contract verification used test wallets on local chain 31337. The browser upload and public certificate lookup were also exercised.

## Findings and fixes

- #16: earlier smoke runs literally supplied 90 or 110 wei. The UI rendered mathematically accurate ETH amounts, but those fixtures were misleading. All writers now convert positive total ETH to integer wei with a shared helper. Legacy on-chain rows retain their history and visibly state their wei amounts. Local demo commodity details are fixture metadata, matched by subject hash. They carry no authoritative quality or quantity claim.
- #17: an idle Hardhat node can leave its latest block far behind wall time. The observed difference was 983 seconds. New auction and certificate deadlines anchor to the later of current time or latest block. The clock also uses this rule after reading the chain.
- #19: the original live bid smoke run timed out, and the backend logged an Ethers filter subscriber error. Read newly mined ranges directly instead of depending on the node's ephemeral filter ID. A failed read retains the cursor for retry. The browser reconnects and refreshes from chain state when its socket opens. Delivery remains live and in-memory.
- #18: add safe startup checks, an idempotent demo seeder and live auction validation. These commands keep the existing node and local database when healthy. Startup refuses to replace an existing deployment record if the node is missing, the chain ID differs or bytecode is absent.

## Local startup and state

For the installed laptop workspace, run from this checkout:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -CheckOnly
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -OpenBrowser
```

The process-scoped execution policy option leaves the machine policy alone. The script expects sibling checkouts `agrotrust-contracts` and `AgroTrust`, the installed `agrotrust-python` dependencies, and the isolated PostgreSQL cluster already initialized in this checkout. It checks the chain ID and three deployed contracts, PostgreSQL readiness, the backend and model health routes, and the Vite proxy routes. It starts missing services on loopback. It never deletes, migrates, or resets the database. Use `-DeployMissing` only for an intentionally new local chain without a deployment record. A stopped Hardhat node has in-memory chain state, so a fresh node cannot recover old contracts or certificate references. See the prior [backend setup](member-2-backend.md) for fresh dependencies and database migrations.

| Service | Address |
| --- | --- |
| Frontend | http://127.0.0.1:5174 |
| Backend | http://127.0.0.1:3001/health |
| Prediction API | http://127.0.0.1:8000/docs |
| Hardhat | http://127.0.0.1:8545, chain ID 31337 |
| PostgreSQL | 127.0.0.1:55433, database member2 |

Run `node frontend/scripts/seed-agriculture.mjs` to bring the three named demo auctions into the local catalogue. Reruns reuse active matching auctions. The catalogue has Punjab bread wheat, Basmati paddy and yellow maize. Names, grades and quantities are fictional local fixtures. Prices are illustrative total test ETH values.

## MetaMask

In a dedicated browser development profile, add a custom network called AgroTrust Local with RPC `http://127.0.0.1:8545`, chain ID `31337`, currency symbol `ETH`, and no block explorer. Create two new development-only Ethereum accounts named Demo Buyer and Demo Seller. Copy their public addresses. Run:

```powershell
node frontend/scripts/fund-local-wallets.mjs <buyer-public-address> <seller-public-address>
```

This tops each up to 10 local test ETH from an unlocked Hardhat account and refuses other chain IDs. It takes public addresses only. Use `node frontend/scripts/authorize-local.mjs <seller-public-address>` if that wallet should also exercise inspector approval. Signing and rejection in the actual extension require user-controlled MetaMask interaction. The review exercised signing through Hardhat test wallets.

## Verification

- Hardhat tests: 11 passed. FastAPI tests: 3 passed. Frontend helper tests: 2 passed. Backend tests: 3 passed. The React production build passed.
- Live `node frontend/scripts/review-auctions.mjs` checked both directions, invalid prices and ties, missing supplier lot, creator self-bid, early finalization, late bids, confirmed winners, and bid history. It waits for the deadline without jumping the node clock.
- Live `node backend/smoke.mjs .artifacts/wheat-sample.jpg` exercises wallet authentication, PostgreSQL negotiation and inspection, unauthorized approval, issuance, certificate lookup, authenticated real-image prediction and a bid event matched to its transaction hash. It adds test fixtures. Use it only on a local development database and chain.
- The browser rendered both agricultural metadata and legacy wei, displayed forward bid history, analyzed a real image, and returned a valid certificate through the verification UI.
- The served model is `wheatvision-logreg-v1`. A deterministic first-three-per-class sample from the reconstructed source-group holdout returned two true negatives, one true positive, two false negatives and one false positive. The fact that the sampled files originated in the publisher's train ZIP does not put them in the rebuilt training fold. These six examples are a smoke sample, not the model's aggregate score.

| Model | Accuracy | Macro F1 | Damage recall | Missed damaged images |
| --- | ---: | ---: | ---: | ---: |
| Majority control | 0.681 | 0.405 | 0.000 | 267 |
| Served logistic regression | 0.738 | 0.720 | 0.757 | 65 |
| Offline CNN | 0.804 | 0.796 | 0.944 | 15 |

Both reported models used the 837-image source-stem holdout. The CNN was selected on independent grouped validation within training. External lots and capture conditions are unverified.

## Remaining integration and security boundaries

- Auctions record authoritative prices, bids and winners. Escrow must handle funds and settlement. Marketplace and warehouse modules must establish wallet eligibility, lot ownership, quantity, custody and canonical request/lot identifiers. A full structured RFQ lifecycle is pending.
- Negotiations and inspection requests persist. The local wallet session store is in-memory, and the development authentication scheme needs the shared production identity integration. The API and Hardhat stay loopback-only. The local node's unlocked accounts and test keys are public development fixtures.
- Inspector approval and the chain receipt protect the backend's official inspection record. The contract separately authorizes inspectors and does not enforce an off-chain inspection ID. Report storage, coupled issuance policy and recovery of certificate references across chain resets need a team decision.
- Live bid events are best-effort within one API process. Durable cursor/replay and reorganization handling are pending. The frontend refreshes confirmed state on reconnection.
- The current model is advisory. CNN serving, broader evaluation, calibration and lot-level validation are pending. The prediction upload path needs a production ingress body limit and deployment access policy.
- Hardhat and Prisma CLI development audit findings remain open. The existing frontend ws override addresses the previously reported frontend advisory.
