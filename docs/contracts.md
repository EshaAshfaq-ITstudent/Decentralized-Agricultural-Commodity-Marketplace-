# AgroTrust contract integration

From the repository root, use Node.js 24 (team and CI version), then run:

```sh
npm ci
npm run build
npm test
```

Hardhat writes the ABI and bytecode under `artifacts/contracts/`. Keep a deployment configuration keyed by chain ID with the three deployed addresses. Deploy `ForwardAuction` and `ReverseAuction` with no constructor arguments. Deploy `QualityCertificate` with a nonzero administrator address, then have that administrator call `setInspector(inspector, true)`. Use a team-controlled administrator address because the administrator is immutable in this version.

## Trading

| Action | ForwardAuction | ReverseAuction |
| --- | --- | --- |
| Create | Seller calls `create(lotRef, closesAt, minimumPrice)` | Buyer calls `create(requestRef, closesAt, maximumPrice)` |
| Participate | Buyer calls `bid(id, totalPrice)` | Supplier calls `offer(id, totalPrice, lotRef)` |
| Read | `getAuction(id)` returns the listing and leader | Same, with the offered lot in `leadingLotRef` |
| Cancel | Creator calls `cancel(id)` before the deadline and first accepted bid | Same |
| Finalize | Any address calls `finalize(id)` at or after the deadline | Same |

`closesAt` is a Unix timestamp in seconds. An auction can be stored as `Open` after the deadline until finalization and the UI should show that state as awaiting finalization. The first bid can equal the price limit. Later prices must strictly improve. Contract calls validate wallet identity against the auction creator, the auction state, deadline, and price. Participation uses the caller's wallet and is permissionless. Bids and offers are public.

Prices are positive integers representing the **total** deal price in agreed minor units. For a native-token escrow integration, use wei across both contracts and use bigint end to end. Treat `subjectRef` and `lotRef` as opaque nonzero bytes32 IDs. Backend and contracts must agree on their encoding, currency, quantity and terms. Store those terms off-chain against the immutable reference and use a new reference when terms change.

Parse `AuctionCreated` from a confirmed transaction receipt to get the new ID. IDs start at 1 and are scoped by chain ID and contract address. The state enum is Missing (0), Open (1), Cancelled (2), Finalized (3). Index `BidAccepted` for history and use `getAuction` to verify current state. Use chain ID, transaction hash and log index to deduplicate events and reconcile events affected by a chain reorganization.

For settlement, verify the configured contract address, a finalized state and a nonzero leader. Forward settlement maps creator to seller and leader to buyer. Reverse settlement maps creator to buyer and leader to seller. Consume `leadingPrice` and `leadingLotRef` from the finalized contract state. Make settlement idempotent per chain, auction contract and auction ID. Finalizing with zero bids records a zero winner, price and lot reference. These contracts take no deposits. Escrow, participant eligibility, listing ownership, supplier quantities and procurement criteria remain integration responsibilities.

## Quality certificates

An authorized inspector calls `issue(lotRef, reportHash, expiresAt)`. Compute `reportHash` as Keccak-256 of the exact report bytes retained off-chain. Get the ID from `CertificateIssued`, read `certificates(id)`, compare the expected lot and hash, and call `isValid(id)` to verify current status. Certificates expire at the stated Unix timestamp. Multiple certificates may reference one lot, so select a certificate ID explicitly.

The administrator or original issuer while still authorized can call `revoke(id)`. Removing an inspector blocks new issuance and inspector-initiated revocation. Previously issued records keep their status until expiry or administrator revocation. Use `InspectorUpdated`, `CertificateIssued` and `CertificateRevoked` to build the inspection history. An inspector's certificate records an attestation about a specific report. Physical lot identity and report contents require off-chain verification.
