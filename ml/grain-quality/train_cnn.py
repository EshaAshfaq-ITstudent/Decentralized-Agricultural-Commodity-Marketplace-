"""Train a CPU-sized CNN with the original WheatVision holdout."""
import argparse
from collections import Counter
import copy
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import torch
from sklearn.metrics import classification_report, confusion_matrix, ConfusionMatrixDisplay
from sklearn.model_selection import StratifiedGroupKFold
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

from baseline import load_data


def split(features, labels, groups, digests):
    outer, test = next(StratifiedGroupKFold(5, shuffle=True, random_state=42)
                       .split(features, labels, groups))
    train, validation = next(StratifiedGroupKFold(5, shuffle=True, random_state=43)
                             .split(features[outer], labels[outer], groups[outer]))
    partitions = (outer[train], outer[validation], test)
    for i, left in enumerate(partitions):
        if set(labels[left]) != {0, 1}:
            raise ValueError("Every partition needs both classes")
        for right in partitions[i + 1:]:
            if (set(groups[left]) & set(groups[right])
                    or {digests[j] for j in left} & {digests[j] for j in right}):
                raise ValueError("Photo variants overlap across partitions")
    return partitions


def network():
    return nn.Sequential(
        nn.Conv2d(3, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU(), nn.MaxPool2d(2),
        nn.Conv2d(16, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
        nn.Conv2d(32, 48, 3, padding=1), nn.BatchNorm2d(48), nn.ReLU(),
        nn.AdaptiveAvgPool2d(2), nn.Flatten(), nn.Linear(192, 2),
    )


def summarize(labels, predictions, groups):
    count = Counter(groups)
    weights = [1 / count[group] for group in groups]
    return classification_report(labels, predictions, labels=[0, 1],
                                 target_names=["healthy", "damage"], sample_weight=weights,
                                 output_dict=True, zero_division=0)


def evaluate(model, data, criterion):
    model.eval()
    predictions, loss = [], 0.0
    with torch.inference_mode():
        for images, labels in data:
            logits = model(images)
            loss += criterion(logits, labels).item() * len(labels)
            predictions.extend(logits.argmax(dim=1).tolist())
    return loss / len(data.dataset), predictions


def augment(images):
    horizontal = torch.rand(len(images), 1, 1, 1) < 0.5
    images = torch.where(horizontal, images.flip(-1), images)
    brightness = 0.9 + 0.2 * torch.rand(len(images), 1, 1, 1)
    return (images * brightness).clamp(0, 1)


def train_model(archives, output, epochs):
    torch.manual_seed(42)
    torch.set_num_threads(4)
    features, labels, groups, digests, _, excluded = load_data(archives)
    train, valid, test = split(features, labels, groups, digests)
    images = torch.from_numpy(features.reshape(-1, 24, 24, 3)).permute(0, 3, 1, 2)
    targets = torch.from_numpy(labels).long()
    loaders = [DataLoader(TensorDataset(images[indices], targets[indices]), batch_size=64, shuffle=(i == 0))
               for i, indices in enumerate((train, valid, test))]
    counts = np.bincount(labels[train])
    criterion = nn.CrossEntropyLoss(weight=torch.tensor(len(train) / (2 * counts), dtype=torch.float32))
    model = network()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.001)
    history, best_score, best_weights = [], -1, None
    for epoch in range(1, epochs + 1):
        model.train()
        total = 0.0
        for batch, expected in loaders[0]:
            optimizer.zero_grad()
            loss = criterion(model(augment(batch)), expected)
            loss.backward()
            optimizer.step()
            total += loss.item() * len(expected)
        loss, prediction = evaluate(model, loaders[1], criterion)
        score = summarize(labels[valid], prediction, groups[valid])["macro avg"]["f1-score"]
        row = {"epoch": epoch, "train_loss": total / len(train), "validation_loss": loss, "validation_macro_f1": score}
        history.append(row)
        print(row, flush=True)
        if score > best_score:
            best_score = score
            best_weights = copy.deepcopy(model.state_dict())
            best_epoch = epoch

    model.load_state_dict(best_weights)
    _, prediction = evaluate(model, loaders[2], criterion)
    report = summarize(labels[test], prediction, groups[test])
    matrix = confusion_matrix(labels[test], prediction, labels=[0, 1])
    splits = {name: {"images": np.bincount(labels[indices]).tolist(),
                     "stems": len(set(groups[indices]))}
              for name, indices in zip(("train", "validation", "holdout"), (train, valid, test))}
    output.mkdir(parents=True, exist_ok=True)
    torch.save({"weights": best_weights, "model_version": "wheatvision-cnn-v1",
                "preprocessing": "rgb-pad24-v1", "class_order": ["healthy", "damage"]}, output / "cnn.pt")
    result = {"best_epoch": best_epoch, "classification_report": report, "confusion_matrix": matrix.tolist(),
              "splits": splits, "excluded_folders": dict(excluded), "history": history}
    (output / "evaluation.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({key: value for key, value in result.items() if key != "history"}, indent=2))

    fig, ax = plt.subplots()
    for key in ("train_loss", "validation_loss"):
        ax.plot([row[key] for row in history], label=key)
    ax.set(xlabel="Epoch (starting at 1)", ylabel="Weighted cross entropy", xticks=range(1, epochs + 1))
    for line in ax.lines:
        line.set_xdata(range(1, epochs + 1))
    ax.legend()
    fig.tight_layout()
    fig.savefig(output / "loss.png")
    plt.close(fig)

    display = ConfusionMatrixDisplay(matrix, display_labels=["healthy", "damage"])
    display.plot(cmap="Greens")
    display.figure_.savefig(output / "confusion-matrix.png")
    plt.close(display.figure_)

    fig, axes = plt.subplots(2, 5, figsize=(10, 4))
    for label, row in enumerate(axes):
        candidates = train[labels[train] == label]
        _, positions = np.unique(groups[candidates], return_index=True)
        for axis, index in zip(row, candidates[positions[:5]]):
            axis.imshow(features[index].reshape(24, 24, 3))
            axis.set_title(["Healthy", "Damage"][label])
            axis.axis("off")
    fig.tight_layout()
    fig.savefig(output / "sample-thumbnails.png")
    plt.close(fig)

    fig, ax = plt.subplots()
    x = np.arange(len(splits))
    for label, name in enumerate(("healthy", "damage")):
        ax.bar(x + 0.35 * label, [part["images"][label] for part in splits.values()], width=0.35, label=name)
    ax.set(xticks=x + 0.175, xticklabels=list(splits), ylabel="Images")
    ax.legend()
    fig.tight_layout()
    fig.savefig(output / "class-distribution.png")
    plt.close(fig)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--epochs", type=int, default=12)
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be positive")
    train_model(args.archives, args.output, args.epochs)
