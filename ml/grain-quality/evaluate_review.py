"""Choose an advisory review band without using the outer holdout."""
import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np
from scipy.special import expit
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.linear_model import LogisticRegression

from baseline import load_data
from api import Model


def group_weights(groups):
    counts = Counter(groups)
    return np.array([1 / counts[group] for group in groups])


def results(scores, labels, groups, low, high):
    review = (scores >= low) & (scores <= high)
    missed = (labels == 1) & (scores < low)
    weights = group_weights(groups)
    return {"review_rate": float(np.average(review, weights=weights)),
            "missed_damage": int(missed.sum()),
            "damage_safe_recall": float(1 - np.average(missed[labels == 1], weights=weights[labels == 1]))}


def evaluate(archives, model_path, output):
    features, labels, groups, digests, _, _ = load_data(archives)
    outer, holdout = next(StratifiedGroupKFold(5, shuffle=True, random_state=42).split(features, labels, groups))
    train, validation = next(StratifiedGroupKFold(5, shuffle=True, random_state=43)
                             .split(features[outer], labels[outer], groups[outer]))
    train, validation = outer[train], outer[validation]
    partitions = (train, validation, holdout)
    for i, left in enumerate(partitions):
        for right in partitions[i + 1:]:
            if set(groups[left]) & set(groups[right]) or {digests[j] for j in left} & {digests[j] for j in right}:
                raise ValueError("Evaluation partition overlap")
    estimator = LogisticRegression(class_weight="balanced", max_iter=1000)
    estimator.fit(features[train], labels[train])
    validation_scores = estimator.predict_proba(features[validation])[:, 1]
    # Equal distances around the existing 0.5 decision boundary. Keep at most 25% in review.
    choices = []
    for low in np.arange(0.2, 0.51, 0.025):
        summary = results(validation_scores, labels[validation], groups[validation], low, 1-low)
        if summary["review_rate"] <= .25:
            choices.append((summary["damage_safe_recall"], -summary["review_rate"], round(float(low), 3)))
    if not choices:
        raise ValueError("No review policy fits the validation budget")
    _, _, low = max(choices)
    high = round(1 - low, 3)
    model = Model.load(model_path)
    holdout_scores = expit(features[holdout] @ model.weights + model.bias)
    prediction = (holdout_scores > 0.5).astype(int)
    summary = {"model_version": model.version, "low": low, "high": high,
               "validation": results(validation_scores, labels[validation], groups[validation], low, high),
               "holdout": results(holdout_scores, labels[holdout], groups[holdout], low, high),
               "holdout_binary_confusion": confusion_matrix(labels[holdout], prediction, labels=[0, 1]).tolist(),
               "holdout_binary_report": classification_report(labels[holdout], prediction, labels=[0, 1],
                   target_names=["healthy", "damage"], sample_weight=group_weights(groups[holdout]), output_dict=True)}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("model", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    evaluate(args.archives, args.model, args.output)
