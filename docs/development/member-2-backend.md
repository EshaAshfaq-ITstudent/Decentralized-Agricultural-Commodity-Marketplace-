# Member 2 inspection and negotiation

Issue #11 stacks on the browser auction branch (PR #13). The runtime also needs the local deployment from PR #6 and the prediction service from PR #12. Review the parents before retargeting the PR. No changes were sent to main.

## Decisions and interfaces

- The browser and backend read confirmed auction events and state. The database owns inspection requests, approval and certificate transaction references, plus private negotiation messages. It stores no competing auction outcomes.
- Local login uses a one-use, two-minute wallet challenge and a 30-minute in-memory bearer session. Sessions reset when the API restarts. The certificate registry is authoritative for inspector permissions. The two negotiation wallets are the only parties allowed to read or write its messages.
- The API takes a report hash at approval. The approving inspector later issues the certificate with MetaMask. A successful receipt from the configured registry must match the approving inspector, lot and report hash before the API records it. Preserve the report separately. Verification reads live on-chain validity.
- The browser sends wheat images through the upload proxy and the backend offers an authenticated prediction proxy as well. Predictions are advisory and never approve or issue a certificate automatically.
- WebSocket bid notifications are public auction events and cause the UI to refresh from the chain. This local transport has no replay or durable delivery. Refresh the catalogue after reconnection. Participant identity, lot ownership, escrow, physical custody, and shared production authentication are team integration responsibilities.
- Keep the API and node loopback-only. The development database, deployment JSON, prediction artifact, sample images and service logs are ignored. The current Prisma CLI audit has four high entries tied to its dependency tree. Its suggested upgrade crosses a major version and was left for team review.

## Local execution

Use Node 24, Python 3.14, PostgreSQL, and the local Hardhat checkout. Start the prediction API as described in [quality setup](member-2-quality.md). Start the local chain in the contract checkout with `npm exec -- hardhat node --hostname 127.0.0.1` after installing and compiling. In this checkout run:

```powershell
npm ci --prefix frontend
npm ci --prefix backend
node frontend/scripts/deploy-local.mjs ../agrotrust-contracts
```

Set `DATABASE_URL` in `backend/.env` to an existing dedicated development PostgreSQL database. From the backend directory run:

```powershell
npm exec -- prisma generate
npm run db:deploy
npm start
```

From the checkout root run `npm run dev --prefix frontend`. The default UI is http://127.0.0.1:5173. To use port 5174, set `AGROTRUST_UI_ORIGIN=http://127.0.0.1:5174` in the API's environment and use `npm run dev --prefix frontend -- --port 5174`.

For inspection approval, authorize a wallet with `node frontend/scripts/authorize-local.mjs <test-wallet-address>`. Use a locally funded test wallet on MetaMask network 31337. Do not use a real account or share private keys.

## Verification

- `npm test --prefix backend` tests wallet challenge replay, authentication, validation, unauthorized approval, and missing certificate behavior.
- `node backend/smoke.mjs <wheat-jpeg-path>` requires local services. It verifies signed requests, PostgreSQL approval and negotiation, a confirmed on-chain certificate, a real wheat prediction, and a live bid notification. Run it against an isolated test database and chain because it creates fixtures.
- The original 11 Solidity tests and 3 FastAPI tests passed locally. The React production build, Prisma migration and live backend smoke run also passed. The browser was opened locally. Interactive MetaMask signing still needs a manual check.

## Functional review

See [the integration review and startup guide](member-2-local-review.md) for issues #16 through #19.
