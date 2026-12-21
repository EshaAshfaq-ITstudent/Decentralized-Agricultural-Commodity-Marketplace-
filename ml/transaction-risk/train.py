"""Suspicious-transaction model (FR-20, NFR-09). Isolation Forest on order-level features.

DATA IS SYNTHETIC and anomalies are INJECTED, so every metric is "simulated" and is not real-world fraud
accuracy. Run: python train.py  -> model_artifacts/risk_model.joblib and metrics.json
"""
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

from features import FEATURES, prep

SEED = 42
MODEL_VERSION = "tx-risk-iforest-1.0.0"
OUT = Path(__file__).parent / "model_artifacts"


def make_synthetic(n_normal=4000, n_anom=200, seed=SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    def normal(n):
        return pd.DataFrame({
            "order_value_eth": rng.lognormal(0.0, 0.7, n),
            "price_vs_reserve_pct": rng.gamma(2.0, 6.0, n),          # winning price above the reserve
            "party_cancel_rate": rng.beta(1.2, 18, n),
            "party_orders_7d": rng.poisson(2.0, n),
            "hours_create_to_fund": rng.gamma(3.0, 6.0, n),
        })

    base = normal(n_normal)
    base["label"] = 0
    quarter = n_anom // 4
    groups = []
    g = normal(quarter); g["price_vs_reserve_pct"] = rng.uniform(150, 400, quarter); groups.append(g)           # inflated price
    g = normal(quarter); g["party_orders_7d"] = rng.integers(12, 30, quarter); groups.append(g)               # burst of orders
    g = normal(quarter); g["party_cancel_rate"] = rng.uniform(0.5, 0.95, quarter); groups.append(g)           # repeated cancellations
    rest = n_anom - 3 * quarter
    g = normal(rest); g["order_value_eth"] = rng.lognormal(3.0, 0.4, rest); g["hours_create_to_fund"] = rng.uniform(0, 0.2, rest); groups.append(g)  # huge, instantly funded
    for g in groups:
        g["label"] = 1
    return pd.concat([base, *groups], ignore_index=True).sample(frac=1, random_state=seed).reset_index(drop=True)


def zscore_baseline(train_prepped: pd.DataFrame, prepped: pd.DataFrame, z=3.0) -> np.ndarray:
    mean, std = train_prepped.mean(), train_prepped.std().replace(0, 1)
    return ((prepped - mean).abs() / std > z).any(axis=1).astype(int).to_numpy()


def main():
    df = make_synthetic()
    train_val, test = train_test_split(df, test_size=0.25, stratify=df["label"], random_state=SEED)
    train, val = train_test_split(train_val, test_size=0.2, stratify=train_val["label"], random_state=SEED)

    train_normal = prep(train[train["label"] == 0])      # unsupervised fit on normal history only: labels never fit the model
    scaler = StandardScaler().fit(train_normal)
    model = IsolationForest(n_estimators=400, contamination="auto", random_state=SEED).fit(scaler.transform(train_normal))
    score = lambda frame: -model.score_samples(scaler.transform(prep(frame)))

    val_scores = score(val)                               # threshold is tuned on validation only, then frozen
    candidates = np.unique(np.quantile(val_scores, np.linspace(0.80, 0.995, 80)))
    threshold = float(max(candidates, key=lambda t: f1_score(val["label"], (val_scores > t).astype(int))))

    test_scores = score(test)
    pred = (test_scores > threshold).astype(int)
    base = zscore_baseline(train_normal, prep(test))
    metrics = {
        "model_version": MODEL_VERSION,
        "data": "SYNTHETIC with injected anomalies - simulated results, not real-world fraud accuracy",
        "n_train_normal": int(len(train_normal)), "n_val": int(len(val)), "n_test": int(len(test)),
        "threshold_tuned_on": "validation split",
        "isolation_forest": {"precision": round(precision_score(test["label"], pred), 4), "recall": round(recall_score(test["label"], pred), 4),
                             "f1": round(f1_score(test["label"], pred), 4), "roc_auc": round(roc_auc_score(test["label"], test_scores), 4)},
        "baseline_zscore_rule": {"precision": round(precision_score(test["label"], base), 4), "recall": round(recall_score(test["label"], base), 4),
                                 "f1": round(f1_score(test["label"], base), 4)},
    }
    OUT.mkdir(exist_ok=True)
    joblib.dump({
        "model": model, "scaler": scaler, "features": FEATURES, "version": MODEL_VERSION,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "score_scale": {"normal_median": float(np.median(score(train[train["label"] == 0]))),
                        "anomaly_median": float(np.median(score(val[val["label"] == 1]))), "threshold_raw": threshold},
        "train_means": train_normal.mean().to_dict(), "train_stds": train_normal.std().to_dict(),
    }, OUT / "risk_model.joblib")
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
