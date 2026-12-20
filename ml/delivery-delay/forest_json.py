"""Export scikit-learn forests to plain JSON and run them with numpy only.

The repository serves models without pickle (see ml/grain-quality). This keeps the same policy: the artifact is
inert data, and serving needs no scikit-learn.
"""
import numpy as np


def export_forest(forest):
    trees = []
    for estimator in forest.estimators_:
        t = estimator.tree_
        trees.append({"left": t.children_left.tolist(), "right": t.children_right.tolist(),
                      "feature": t.feature.tolist(), "threshold": t.threshold.tolist(),
                      "value": t.value[:, 0, :].tolist()})
    return trees


class Forest:
    def __init__(self, trees):
        self.trees = [{k: np.asarray(v) for k, v in tree.items()} for tree in trees]
        if not self.trees:
            raise ValueError("Empty forest")
        for tree in self.trees:
            if not (len(tree["left"]) == len(tree["right"]) == len(tree["feature"]) == len(tree["value"])):
                raise ValueError("Inconsistent tree arrays")
            if not np.isfinite(tree["value"]).all():
                raise ValueError("Non-finite tree values")

    def per_tree(self, x):
        """Return an array (trees, outputs) of leaf values for one feature vector."""
        out = []
        for tree in self.trees:
            node = 0
            while tree["left"][node] != -1:
                node = tree["left"][node] if x[tree["feature"][node]] <= tree["threshold"][node] else tree["right"][node]
            out.append(tree["value"][node])
        return np.asarray(out)

    def probability(self, x):
        """Mean probability of class 1 (each tree's leaf is normalised first)."""
        leaves = self.per_tree(x)
        leaves = leaves / leaves.sum(axis=1, keepdims=True)
        return float(leaves[:, 1].mean())

    def regress(self, x):
        values = self.per_tree(x)[:, 0]
        return float(values.mean()), float(np.percentile(values, 10)), float(np.percentile(values, 90))
