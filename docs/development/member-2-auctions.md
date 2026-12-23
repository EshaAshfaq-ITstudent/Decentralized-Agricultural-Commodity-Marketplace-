# Member 2 local auctions

Issue #9 stacks the browser on the quality UI branch. It consumes the contract ABI and bytecode built in a separate checkout of PR #6. Deployments are generated locally and excluded from Git. Review both dependencies before retargeting the PR to main.

## Start

From the application checkout:

```powershell
git fetch origin
git worktree add --detach ../agrotrust-contracts origin/member-2/1-trading-contracts
npm ci --prefix ../agrotrust-contracts
npm run build --prefix ../agrotrust-contracts
npm run dev --prefix frontend
```

In a separate terminal from that checkout:

```powershell
npm exec --prefix ../agrotrust-contracts -- hardhat --config ../agrotrust-contracts/hardhat.config.ts node --hostname 127.0.0.1
```

With the node running, deploy with `node frontend/scripts/deploy-local.mjs ../agrotrust-contracts`. Re-run deployment after every chain reset. Select Hardhat chain 31337 and http://127.0.0.1:8545 in MetaMask. Use only local test wallets with locally funded balances. Open http://127.0.0.1:5173/#auctions.

## Integration decision

The catalogue, bid history and transaction receipts come from the chain. No database winner is created. The local browser hashes development reference strings. Production consumers must agree on canonical reference encoding, quantity and currency before integrating. Escrow reads the confirmed winner and price from contract state. Marketplace and warehouse integrations own lot eligibility and physical custody. The browser pages use a local chain and the existing contracts accept bidding without a deposit.
