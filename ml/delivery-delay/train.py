"""Train and evaluate the delivery-delay models with a strict chronological split."""
import argparse
import csv
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.metrics import confusion_matrix, f1_score, mean_absolute_error, precision_score, recall_score

from features import FEATURES, to_matrix
from forest_json import export_forest
from simulate import simulate, write_csv

MODEL_VERSION = "delivery-delay-rf-v1"


def load_rows(path):
    with path.open(newline="", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    rows.sort(key=lambda row: row["dispatched_at"])  # time order, never shuffled
    return rows


def chronological_split(rows, train=0.70, validation=0.15):
    a, b = int(len(rows) * train), int(len(rows) * (train + validation))
    parts = rows[:a], rows[a:b], rows[b:]
    if not (parts[0][-1]["dispatched_at"] <= parts[1][0]["dispatched_at"] and parts[1][-1]["dispatched_at"] <= parts[2][0]["dispatched_at"]):
        raise ValueError("Splits overlap in time")
    return parts


def classification_scores(y, predicted):
    return {"accuracy": float((y == predicted).mean()), "precision": float(precision_score(y, predicted, zero_division=0)),
            "recall": float(recall_score(y, predicted, zero_division=0)), "f1": float(f1_score(y, predicted, zero_division=0)),
            "confusion_matrix": confusion_matrix(y, predicted, labels=[0, 1]).tolist()}


def train(data_path, output, seed=42, data_note="simulated"):
    train_rows, valid_rows, test_rows = chronological_split(load_rows(data_path))
    x_tr, x_va, x_te = (to_matrix(part) for part in (train_rows, valid_rows, test_rows))
    y_tr, y_va, y_te = (np.asarray([int(r["delayed"]) for r in part]) for part in (train_rows, valid_rows, test_rows))
    h_tr, h_te = (np.asarray([float(r["actual_hours"]) for r in part]) for part in (train_rows, test_rows))
    plan_te = np.asarray([float(r["planned_hours"]) for r in test_rows])

    # The decision threshold is chosen on validation only (maximise F1), then frozen before touching test.
    classifier = RandomForestClassifier(n_estimators=40, max_depth=8, min_samples_leaf=20, class_weight="balanced_subsample",
                                        random_state=seed, n_jobs=-1).fit(x_tr, y_tr)
    valid_scores = classifier.predict_proba(x_va)[:, 1]
    threshold = float(max(np.arange(0.2, 0.81, 0.05), key=lambda t: f1_score(y_va, valid_scores >= t, zero_division=0)))
    regressor = RandomForestRegressor(n_estimators=40, max_depth=9, min_samples_leaf=15, random_state=seed, n_jobs=-1).fit(x_tr, h_tr)

    majority = DummyClassifier(strategy="most_frequent").fit(x_tr, y_tr)
    road, weather = FEATURES.index("road_quality"), FEATURES.index("weather_severity")
    rule = ((x_te[:, road] == 2) | (x_te[:, weather] == 2)).astype(int)  # dispatcher rule of thumb
    test_scores = classifier.predict_proba(x_te)[:, 1]
    tree_predictions = np.stack([tree.predict(x_te) for tree in regressor.estimators_])
    low, high = np.percentile(tree_predictions, [10, 90], axis=0)
    prediction = regressor.predict(x_te)

    result = {
        "model_version": MODEL_VERSION,
        "data": "SIMULATED (see simulate.py)" if data_note == "simulated" else "SUPPLIED CSV",
        "seed": seed,
        "rows": {"train": len(train_rows), "validation": len(valid_rows), "test": len(test_rows)},
        "time_ranges": {n: [p[0]["dispatched_at"], p[-1]["dispatched_at"]] for n, p in
                        (("train", train_rows), ("validation", valid_rows), ("test", test_rows))},
        "delay_rate": {"train": float(y_tr.mean()), "test": float(y_te.mean())},
        "decision_threshold": threshold,
        "classification_test": {"majority_class": classification_scores(y_te, majority.predict(x_te)),
                                "poor_road_or_severe_weather_rule": classification_scores(y_te, rule),
                                "random_forest": classification_scores(y_te, (test_scores >= threshold).astype(int))},
        "regression_test": {"naive_planned_hours_mae": float(mean_absolute_error(h_te, plan_te)),
                            "random_forest_mae": float(mean_absolute_error(h_te, prediction)),
                            "tree_spread_p10_p90_coverage": float(((h_te >= low) & (h_te <= high)).mean())},
        "feature_importance": dict(zip(FEATURES, map(float, classifier.feature_importances_))),
    }
    artifact = {"model_version": MODEL_VERSION, "features": FEATURES, "decision_threshold": threshold,
                "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "data_note": data_note,
                "classifier": export_forest(classifier), "regressor": export_forest(regressor)}
    output.mkdir(parents=True, exist_ok=True)
    (output / "delivery-model.json").write_text(json.dumps(artifact), encoding="utf-8")
    (output / "evaluation.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Folder for delivery-model.json and evaluation.json")
    parser.add_argument("--data", type=Path, help="CSV in simulate.py format. Omit to generate simulated data.")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    data = args.data
    data_note = "supplied" if data is not None else "simulated"

    if data is None:
        data = args.output / "simulated-shipments.csv"
        write_csv(data, simulate())

    print(json.dumps(train(data, args.output, args.seed, data_note), indent=2))
