# Member 2 workspace sprint

This sprint stacks on PR #20 and tracks #21 (workspace and auctions), #22 (review policy), #23 (inspection evidence and certificates), and #24 (security/reliability). No contract interface or team-owned module changed. Local auction state continues to come from deployed contracts. Production routing must serve the React entry point for nested routes such as /certificates/1.

## Application changes

- Routes separate overview, marketplace, forward detail, reverse requests and detail, activity, negotiations, quality, inspections, and certificates. The overview counts recently loaded on-chain auctions and labels demo metadata. The underlying catalogue loads up to the latest 50 per contract; it is not a complete historical index. Wallet activity comes from the connected address's BidAccepted events.
- The browser reconnects WebSockets and refreshes mined state on connection. A periodic RPC refresh covers unavailable notifications. Production reorg detection, durable cursors, pagination, and confirmed-depth policy remain team work.
- Approval and rejection require an authorized registry inspector. Rejection requires remarks. Approvals continue to require a report hash. Evidence upload is limited to the open inspection's requester. The requester or an authorized inspector can retrieve the image. Image bytes are persisted only on explicit attachment, omitted from API lists, and never shared with the public certificate route. Attachments carry advisory prediction results from the validated ML service.
- Certificate cards show on-chain status, issuer, lot, report hash, registry and issuance transaction. The QR points to the public verification route at the current host. Loopback QR URLs cannot be opened on another device. The print action uses the browser print dialog and a local print stylesheet.
- Wallet sessions survive navigation and reload within a tab until expiry. The API still uses the local memory-backed session store. Server restarts and account/network changes require sign-in again. UI history retains five advisory results for the current page session and no photos.

The wheat image is [Wheat in field by Rosendahl](https://commons.wikimedia.org/wiki/File:Wheat_in_field.jpg), released into the worldwide public domain according to Wikimedia Commons. The locally vendored copy matches Commons SHA-1 b84956f8571bd07be217dbe98b58afcf2e0115c3.

## Model and rollout decision

Keep serving wheatvision-logreg-v1. The original source-stem holdout has 837 photos, including 267 damaged. The existing CNN checkpoint was selected against grouped validation inside its training pool; this sprint did not tune or retrain it. The logistic table records evaluation of the actual saved serving weights this sprint. Its prediction differs by one damaged image from the prior independent logistic run.

| Binary model | Accuracy | Macro F1 | Damage recall | Damaged images classified healthy |
| --- | ---: | ---: | ---: | ---: |
| Saved logistic regression | 0.737 | 0.719 | 0.753 | 66 |
| Previously evaluated CNN checkpoint | 0.804 | 0.796 | 0.944 | 15 |

The review policy selects a symmetric band around 0.5 from the inner grouped validation data, with a 25% validation review budget. The selected inclusive band is 0.275 to 0.725. On validation it referred 22.7% of samples by source-stem weight and left 26 damaged images labelled healthy outside review. On the untouched outer holdout it referred 32.7% and left 28 damaged images labelled healthy outside review. Referrals are counted separately from correct classifications. The serving weights and binary decision are preserved. These scores are not calibrated probabilities.

Before serving the CNN, agree a review capacity and a damage false-negative target with inspectors. Evaluate a frozen checkpoint on independently collected lots and devices, with a test set unused for threshold or model selection. Confirm serving parity, latency, an identified rollback artifact, and unchanged inspector authority. The current holdout cannot establish independent lot performance.

To regenerate the logistic classification report and review evaluation with the existing artifact:

```powershell
$env:PYTHONPATH = (Resolve-Path ../agrotrust-python).Path
python ml/grain-quality/evaluate_review.py ../wheatvision ../AgroTrust/.artifacts/quality-model.npz .artifacts/review-evaluation.json
```

## Security review

- Prisma 6.19.3 CLI uses @prisma/config -> deepmerge-ts 7.1.5 and effect 3.21.0. The routes use Prisma Client. They do not load project configuration from HTTP input. The [deepmerge advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) requires recursive object graphs and the first patch is a major release. Plan a team compatibility test using migration diff, deploy, and generated client tests. The [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) is patched at 3.22.1. Prisma pins 3.21.0, and this sprint tested an override to 3.22.1. Prisma validation, migration status, and backend tests passed. Backend audit entries dropped from four to three.
- Hardhat 3.24.0 loads zod 3.25.76 through the runner and its validation utility, while solc uses the tmp 0.2.6 override. These are local build dependencies, outside the Express runtime and deployed bytecode. The [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) is fixed in 4.6.6, so do not blindly replace a major used by the runner. The [tmp advisory](https://github.com/advisories/GHSA-7c78-jf6q-g5cm) is fixed in 0.2.7; testing that narrow existing override in the shared Hardhat branch is safer than a forced upgrade. Preserve untrusted-code isolation in CI regardless of audit results.
- FastAPI caps the entire multipart envelope and the file body; Pillow validates actual image type, animation and dimensions. The Express evidence route caps the authenticated raw request before model processing and returns stored media with no-store/nosniff headers.
- The local stack and test credentials are development-only. Production identity storage, image retention, ingress rate limits and certificate link origin need team decisions. A tracked-file pattern scan did not surface private-key blocks or credential-bearing PostgreSQL URLs, and local environment/credential files are ignored. This check covered the current tracked tree.

## Restart and demonstrate

Run from the existing app checkout after installing dependencies and applying the additive migration. Keep Hardhat and PostgreSQL intact:

```powershell
npm ci --prefix frontend
npm ci --prefix backend
Push-Location backend
npm exec -- prisma generate
npm run db:deploy
Pop-Location
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -OpenBrowser
```

If updating a running checkout, stop only the app backend before regenerating the Prisma client on Windows, where its node process locks the engine DLL. Restart the app backend and prediction service after code changes. Hardhat and PostgreSQL can remain running. Startup serves this checkout's prediction API using the existing sibling model artifact.

Open http://127.0.0.1:5174 for overview, /auctions/4 for the demo detail if it exists, /quality for image upload, and /certificates/1 for local verification. Select Hardhat chain 31337 in MetaMask for wallet operations. Sign-in, approval and issuance require the appropriate local accounts. The backend smoke scripts use test accounts without displaying private keys.

## Verification

Ran the frontend build and countdown/price tests, backend unit tests, FastAPI and review-policy tests, and live integration for image permissions, decision locking, negotiation, certificate transaction lookup and WebSocket bids. Applied the additive migration to the local database. Desktop and narrow mobile browser checks included route navigation, search, confirmation cancel, image upload, and QR certificate verification. Wallet signing via MetaMask and the OS print dialog still require interaction outside these checks.
