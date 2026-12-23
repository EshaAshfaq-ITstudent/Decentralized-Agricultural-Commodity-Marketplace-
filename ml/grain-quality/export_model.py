"""Train the published baseline on its training fold and export inference weights."""
import argparse
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold

from baseline import load_data


def export_model(archives, output):
    features, labels, groups, digests, _, _ = load_data(archives)
    train, holdout = next(
        StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42)
        .split(features, labels, groups)
    )
    if set(groups[train]) & set(groups[holdout]):
        raise ValueError("Training and holdout photo groups overlap")
    if {digests[i] for i in train} & {digests[i] for i in holdout}:
        raise ValueError("Training and holdout contain identical images")
    model = LogisticRegression(class_weight="balanced", max_iter=1000)
    model.fit(features[train], labels[train])
    output.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(output, weights=model.coef_[0], bias=model.intercept_[0],
                        version="wheatvision-logreg-v1", preprocessing="rgb-pad24-v1")
    print(f"Exported {output} from {len(train)} training images")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    export_model(args.archives, args.output)
