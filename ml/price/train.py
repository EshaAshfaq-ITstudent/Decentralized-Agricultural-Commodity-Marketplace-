"""Member 1 - wheat price forecasting (FR-10, NFR-09).
Usage:  python train.py                 -> uses data/wheat_prices.csv if present, else SIMULATED data
CSV format: date,market,price   (daily or weekly, PKR per 40 kg)
Chronological split, naive baseline vs RandomForest (and XGBoost if installed), MAE/RMSE on held-out test only.
"""
import json, math, os, datetime as dt
import numpy as np, pandas as pd, joblib
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error

HERE = os.path.dirname(__file__)
VERSION = "price-" + dt.date.today().strftime("%Y%m%d")
FEATURES = ["lag1", "lag7", "lag14", "lag30", "roll7", "roll30", "m_sin", "m_cos"]

def load():
    p = os.path.join(HERE, "data", "wheat_prices.csv")
    if os.path.exists(p):
        df = pd.read_csv(p, parse_dates=["date"]); df["simulated"] = False; return df
    rng = np.random.default_rng(42); d = pd.date_range("2022-01-01", periods=1500); price = 3000.0; rows = []
    for i, day in enumerate(d):
        price += 3 * math.sin(2 * math.pi * i / 365) + rng.normal(0, 25) + 0.4
        rows.append((day, "Karachi", round(price)))
    df = pd.DataFrame(rows, columns=["date", "market", "price"]); df["simulated"] = True; return df

def featurize(s: pd.Series, dates: pd.DatetimeIndex) -> pd.DataFrame:
    f = pd.DataFrame({"lag1": s.shift(1), "lag7": s.shift(7), "lag14": s.shift(14), "lag30": s.shift(30),
                      "roll7": s.shift(1).rolling(7).mean(), "roll30": s.shift(1).rolling(30).mean()})
    f["m_sin"] = np.sin(2 * np.pi * dates.month / 12); f["m_cos"] = np.cos(2 * np.pi * dates.month / 12)
    return f

def main():
    df = load().sort_values("date"); simulated = bool(df["simulated"].iloc[0])
    df = df[df["market"] == df["market"].iloc[0]]
    s = df.set_index("date")["price"].astype(float)
    X = featurize(s, s.index); y = s
    ok = X.dropna().index; X, y = X.loc[ok], y.loc[ok]
    n = len(X); a, b = int(n * 0.7), int(n * 0.85)           # chronological: train / val / test
    Xtr, ytr, Xva, yva, Xte, yte = X[:a], y[:a], X[a:b], y[a:b], X[b:], y[b:]

    naive = Xte["lag1"]
    res = {"naive": {"MAE": mean_absolute_error(yte, naive), "RMSE": math.sqrt(mean_squared_error(yte, naive))}}
    models = {"random_forest": RandomForestRegressor(n_estimators=300, min_samples_leaf=3, random_state=42, n_jobs=-1)}
    try:
        from xgboost import XGBRegressor
        models["xgboost"] = XGBRegressor(n_estimators=400, max_depth=4, learning_rate=0.05, subsample=0.9, random_state=42)
    except Exception: pass
    fitted = {}
    for name, m in models.items():
        m.fit(Xtr, ytr); pr = m.predict(Xte); fitted[name] = m
        res[name] = {"MAE": mean_absolute_error(yte, pr), "RMSE": math.sqrt(mean_squared_error(yte, pr))}
        res[name]["val_MAE"] = mean_absolute_error(yva, m.predict(Xva))
    best = min(fitted, key=lambda k: res[k]["val_MAE"])           # pick on validation, report on test
    resid_std = float(np.std(yva - fitted[best].predict(Xva)))
    meta = {"version": VERSION, "best": best, "residual_std": resid_std, "simulated_data": simulated, "metrics": res,
            "beats_naive": bool(res[best]["MAE"] < res["naive"]["MAE"]), "trained_on": str(dt.date.today())}
    os.makedirs(os.path.join(HERE, "models"), exist_ok=True)
    joblib.dump({"model": fitted[best], "meta": meta}, os.path.join(HERE, "models", "price_model.joblib"))
    json.dump(meta, open(os.path.join(HERE, "models", "metrics.json"), "w"), indent=2)
    print(json.dumps(meta, indent=2))
    if simulated: print("\nWARNING: trained on SIMULATED data. Do not present these metrics as real-world accuracy.")

if __name__ == "__main__":
    main()

