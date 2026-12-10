# AgroTrust
A decentralized agricultural commodity marketplace enabling transparent trading, smart contract-based escrow, intelligent price forecasting, and secure supply chain traceability.

AgroTrust is a team project for growers, buyers, inspectors, warehouse operators, and logistics partners. Its goal is to follow a commodity lot from listing and quality review through trading, settlement, and shipment.

## Project workstreams

| Workstream | Role in the project |
| --- | --- |
| Marketplace and participants | Maintain lot listings, ownership, quantities, units, and participant eligibility. |
| Trading and quality intelligence | Run forward and reverse auctions, negotiate trade terms, assess grain images, and issue verifiable quality certificates after inspector approval. |
| Escrow and settlement | Use the confirmed auction outcome and agreed price to coordinate payment and settlement. |
| Warehousing, logistics, and traceability | Record custody, inspection handoffs and shipment events against shared lot references. |
| Price forecasting | Explore historical prices to support pricing decisions. Grain-image assessment is a separate model and serves a different purpose. |

## Development status

Member 2's trading and quality demo is available on its development branch. The auction contracts, quality baseline, and follow-on UI and integration work are in open pull requests. Marketplace, escrow, warehousing, logistics, traceability, and forecasting describe the broader project scope. Check the relevant module branch or pull request for implementation status.

- [Auction and certificate contracts](https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-/pull/6)
- [Grain quality baseline](https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-/pull/7)
- [Trading and quality handover](https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-/blob/member-2/29-harvest-exchange/docs/development/member-2-handover.md)
- [Team MetaMask setup and Inspector verification](https://github.com/EshaAshfaq-ITstudent/Decentralized-Agricultural-Commodity-Marketplace-/blob/member-2/29-harvest-exchange/docs/development/member-2-metamask-setup.md)

## Team workflow

Use an issue to track the work, develop on a feature branch, and open a pull request for teammate review. If your work depends on another branch, name that dependency in the PR. Record the checks you actually ran. Close an issue when the agreed work is accepted. For work intended for main, use a closing keyword such as `Closes #29` in the final PR targeting main once it covers the issue's acceptance criteria.

The local demo uses Hardhat test ETH and development-only wallets. Keep credentials and private keys out of the repository.
`n
See also the [contract setup](docs/contracts.md) and [Member 2 development log](docs/development/member-2.md).
