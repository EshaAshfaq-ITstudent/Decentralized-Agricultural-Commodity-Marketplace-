# Member 2 ten-minute demonstration

## Before presenting

From the agrotrust-backend checkout run:

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -IsolatedDemo -OpenBrowser

Keep the currently running chain alive. If a Hardhat restart has already lost its state, do not point old PostgreSQL records at the fresh chain. Preserve the existing manifests and database schema. After the old Hardhat, frontend and backend listeners are stopped, initialize a fresh named profile with the command below. It creates another manifest and schema. Preserve the old files and database schema. The script refuses a missing recorded deployment and does not reset an existing schema. See the handover for first setup.

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Start-AgroTrust.ps1 -IsolatedDemo -DemoProfile final02 -DeployMissing
    $env:AGROTRUST_DEPLOYMENT = (Resolve-Path frontend/public/local-deployment-demo-final02.json).Path
    node frontend/scripts/seed-agriculture.mjs

Choose another unused lowercase profile name on later recoveries. To reuse that running demo, pass the same -DemoProfile without -DeployMissing.

The current local checkpoint is discovered from the sibling agrotrust-cnn checkout or can be set with AGROTRUST_CNN_MODEL before starting FastAPI. The checkpoint is local and loaded with weights_only. If absent, logistic inference still works.

Prepare two separate local-only Ethereum wallets in MetaMask. Add the custom network with RPC http://127.0.0.1:8545, chain ID 31337, symbol ETH and no explorer. Connect the test wallets to the app. Top up using only public addresses:

    node frontend/scripts/fund-local-wallets.mjs BUYER_ADDRESS SELLER_ADDRESS
    $env:AGROTRUST_DEPLOYMENT = (Resolve-Path frontend/public/local-deployment-demo.json).Path
    node frontend/scripts/authorize-local.mjs SELLER_ADDRESS

For certificate work, use a 32-byte Keccak report hash computed over the actual local report bytes. Copy the auction's bytes32 lot reference from the detail page so the inspection and certificate refer to the same lot.

## Live sequence

| Minute | Show |
| --- | --- |
| 0-1 | Open http://127.0.0.1:5174/ and describe confirmed open/finalized counts. Select the seller and check local chain 31337. |
| 1-2 | On /auctions, create a one-minute wheat sale with a unique text lot reference and a 0.40 test ETH floor. Confirm the app dialog. Approve the MetaMask transaction, then wait for the confirmed hash. |
| 2-3 | Switch to the buyer and open the new detail. Submit 0.46 test ETH. Reject it in the MetaMask popup and verify the UI shows rejection and the chain history is unchanged. Submit again and approve. Confirm the bid and history under /activity. |
| 3-4 | After the countdown, finalize and approve in MetaMask. Open /reverse to show the seeded maize request and supplier offer, or demonstrate the separate reverse smoke beforehand. |
| 4-5 | Sign in as buyer under /negotiations. Start a thread using seller's public address and the auction reference. Send a delivery question. Switch to seller, sign in and read the thread. |
| 5-6 | Upload a sample under /quality. Compare the default with the experimental CNN on the same image. Open /model-evaluation for the holdout metrics and plots. |
| 6-7 | As buyer request inspection for the sale lot and attach the image. Show the advisory result and the authenticated inspector queue. |
| 7-9 | As authorized seller/inspector approve with a report hash, issue a certificate, approve the transaction and record the receipt. Use a separate inspection if demonstrating rejection, since decisions are terminal. |
| 9-10 | Follow the certificate link and show the QR, issuer, transaction, report hash and live validity. The loopback QR works on this computer. |

The extension approval/rejection and printing steps need human execution. Automated smoke scripts use Hardhat development signers and do not attest to the extension UI.

## Integration and review order

After approval, preserve full commit ancestry. Merge the base first and retarget each child to the target with its parents present. Review each new diff and rerun CI. Suggested order is #6 then #26 for contracts, and #7 then #12 for ML setup. The training branch #14 can follow #12 independently. The app stack is #13, #15, #20, #25, #27, then #28. There is no reason to close earlier issues as duplicates solely because a later PR builds on them.

Do not treat a chain confirmation as a payment settlement. Marketplace supplies canonical lots and eligibility. Escrow consumes confirmed winners and exact wei amounts. Warehouse attests custody and inspection handoff. Logistics uses settled shipment references.

Cross-stack merge check: a simulated merge of the app delivery and the Hardhat patch found an add/add conflict in the root .gitignore. Preserve the union of both sets of exclusions at the first cross-stack conflict and rerun the ignored credential and artifact checks. The simulated merge with the CNN training branch was clean. No merge was applied.

## Team MetaMask setup

[Import the five funded development wallets and verify Inspector access](member-2-metamask-setup.md).
