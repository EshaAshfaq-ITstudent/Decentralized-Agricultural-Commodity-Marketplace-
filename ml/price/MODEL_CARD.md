# Model card - Wheat price forecast (Member 1)
- **Intended use:** decision support only (FR-10). Never authorises blockchain transactions.
- **Data:** `data/wheat_prices.csv` (date, market, price PKR/40kg). **No licensed dataset verified yet** - until one is added the trainer falls back to SIMULATED data and `/predict/price` says so. TODO: source from public PBS / AMIS / provincial market bulletins and record the licence here.
- **Method:** lag + rolling-mean + month features; naive (last value) baseline vs RandomForest / XGBoost; model chosen on validation MAE.
- **Split:** chronological 70 / 15 / 15 (no shuffling, no leakage - features use only past values).
- **Metrics:** see `models/metrics.json` after `python train.py`. Recorded (2026-12-09, simulated data): naive MAE 21.37 / RMSE 26.93; RandomForest MAE 23.05 / RMSE 28.97; XGBoost MAE 24.92 / RMSE 30.85. RandomForest was selected on validation MAE, but `beats_naive` is `false`.
- **Failure cases:** policy shocks, floods, import bans, sparse markets; multi-step forecasts degrade with horizon; uncertainty band is rough.
- **Serving:** `POST /predict/price` returns model version, timestamp, per-day band; failed inference returns `status: unavailable`.
