# Model card: suspicious transaction risk (Member 3)

- **Version:** tx-risk-iforest-1.0.0. Isolation Forest on scaled, log-transformed features. Alert threshold tuned on the validation split only.
- **Use:** rank escrow orders for human review (FR-20). It is advisory. It never blocks trading, moves funds or proves fraud.
- **Inputs (all derivable from confirmed chain data):** `order_value_eth`, `price_vs_reserve_pct` (winning price against the auction reserve), `party_cancel_rate` and `party_orders_7d` (buyer's history from Escrow events), `hours_create_to_fund`.
- **Data:** fully SYNTHETIC (4,000 normal rows, 200 injected anomalies in four patterns: inflated price, order bursts, repeated cancellations, very large instantly funded orders). No real fraud dataset was used, so all numbers are simulated and are not real-world accuracy.
- **Method:** fitted on normal training rows only, so labels never train the model. Stratified train/validation/test split. The test split is used once.

## Results (simulated test split, see `model_artifacts/metrics.json`)

| Method | Precision | Recall | F1 |
|---|---|---|---|
| Isolation Forest (ROC-AUC 0.970) | 0.539 | 0.560 | 0.549 |
| Baseline: any feature beyond 3 standard deviations | 0.516 | 1.000 | 0.680 |

**Honest reading:** the injected anomalies are extreme in single features, so the simple rule beats the forest on F1. The forest ranks orders well (AUC 0.970) but its alert threshold is imperfect. Report both rows. Do not claim the forest outperforms the baseline here. Subtler multi-feature patterns in real data are untested.

**Limitations:** synthetic data, uncalibrated thresholds, no history for new wallets, reason indicators are z-score explanations and not causal. If the model file is missing the API returns `status: "unavailable"` and trading continues.
