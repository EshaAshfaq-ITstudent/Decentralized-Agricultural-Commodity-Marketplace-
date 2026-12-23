# Member 3 local setup (quick reference)

Requirements: Node 22.13+ (CI uses 24), Python 3.12+, PostgreSQL 15+ and Git. Run each long-lived command in its own terminal.

```powershell
npm ci; npm ci --prefix backend; npm ci --prefix frontend
npx hardhat test                                   # 41 passing
npx hardhat build
npx hardhat node --hostname 127.0.0.1              # terminal 1, keep open
node frontend/scripts/deploy-local.mjs .           # deploys all contracts, writes frontend/public/local-deployment.json
```
Database: create an empty database, copy `backend/.env.example` to `backend/.env`, set `DATABASE_URL`, then in `backend/`: `npx prisma generate`, `npm run db:deploy`, `npm start` (terminal 2).
Risk service (terminal 3), in `ml/transaction-risk`: create a virtual environment, `pip install -r requirements.txt`, `python train.py`, `python -m uvicorn api:app --host 127.0.0.1 --port 8003`.
Frontend (terminal 4): `npm run dev --prefix frontend`, then open http://127.0.0.1:5173.

One-command check of the whole Member 3 slice (needs all services above): `node backend/smoke-member3.mjs`. It prints `ALL MEMBER 3 CHECKS PASSED`.

Wallets for manual testing: create development-only accounts, then `node frontend/scripts/fund-member3-wallets.mjs <addresses>`, `node frontend/scripts/authorize-member3.mjs arbitrator <address>` and `... reporter <address>`. Use `node frontend/scripts/advance-time.mjs <seconds>` to demonstrate deadlines.
After restarting Hardhat the chain is empty: delete `frontend/public/local-deployment.json` and deploy again.
