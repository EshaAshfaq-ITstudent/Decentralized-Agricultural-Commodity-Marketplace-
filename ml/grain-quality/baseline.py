"""Evaluate a binary WheatVision image classifier on source-photo groups."""

import argparse
from collections import Counter
from hashlib import file_digest, sha256
from io import BytesIO
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageOps
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import StratifiedGroupKFold


ARCHIVES = {
    "train": "b97e9b8e855f28e4bc19eebca826d6c33fe3995bbfa0bfd194718251977e2902",
    "valid": "7b04e0bbff99df17754dfc7f6efd29bdc416e091278a6836aa5874fe91255e04",
    "test": "f006ab624288daa895036a0b6d0d2cadc2eee696bf8849c6f2841826b92e72b4",
}
LABELS = {"healthy": 0, "damage": 1}


def load_data(directory):
    features, labels, groups, digests = [], [], [], []
    source_groups = {}
    excluded = Counter()
    for split, expected_digest in ARCHIVES.items():
        path = directory / f"{split}.zip"
        with path.open("rb") as archive_file:
            if file_digest(archive_file, "sha256").hexdigest() != expected_digest:
                raise ValueError(f"Unexpected WheatVision v1 checksum: {path}")
        source_groups[split] = set()
        with ZipFile(path) as archive:
            for name in sorted(archive.namelist()):
                parts = PurePosixPath(name).parts
                if len(parts) != 4 or parts[1] != "images":
                    continue
                category, filename = parts[2:]
                if category not in LABELS:
                    excluded[category] += 1
                    continue
                group, marker, _ = filename.partition(".rf.")
                if not marker:
                    raise ValueError(f"Missing source-photo identifier in {name}")
                with Image.open(BytesIO(archive.read(name))) as image:
                    rgb = ImageOps.exif_transpose(image).convert("RGB")
                    digest = sha256(f"{rgb.size}:".encode() + rgb.tobytes()).digest()
                    thumbnail = ImageOps.pad(rgb, (24, 24), color="white")
                features.append(np.asarray(thumbnail, dtype=np.float32).reshape(-1) / 255)
                labels.append(LABELS[category])
                groups.append(group)
                digests.append(digest)
                source_groups[split].add(group)
    return np.stack(features), np.asarray(labels), np.asarray(groups), digests, source_groups, excluded


def evaluate(directory):
    features, labels, groups, digests, source_groups, excluded = load_data(directory)
    print(f"Excluded image folders: {dict(sorted(excluded.items()))}")
    print(f"Published train/test shared source stems: {len(source_groups['train'] & source_groups['test'])}")

    splitter = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42)
    train, test = next(splitter.split(features, labels, groups))
    if set(groups[train]) & set(groups[test]):
        raise ValueError("A source stem appears on both sides of the split")
    if {digests[i] for i in train} & {digests[i] for i in test}:
        raise ValueError("An exact decoded image appears on both sides of the split")
    for name, indices in (("Train", train), ("Holdout", test)):
        if set(labels[indices]) != set(LABELS.values()):
            raise ValueError(f"{name} must contain both classes")
        print(f"{name}: {len(indices)} images, {len(set(groups[indices]))} source stems, "
              f"healthy/damage counts {np.bincount(labels[indices]).tolist()}")

    models = {
        "Majority-class control": DummyClassifier(strategy="most_frequent"),
        "RGB thumbnail logistic regression": LogisticRegression(
            class_weight="balanced", max_iter=1000
        ),
    }
    # Give each original photo stem equal weight regardless of image variants.
    group_count = Counter(groups[test])
    weights = [1 / group_count[group] for group in groups[test]]
    for name, model in models.items():
        model.fit(features[train], labels[train])
        predicted = model.predict(features[test])
        print(f"\n{name} (source-stem weighted)")
        print(classification_report(labels[test], predicted, labels=list(LABELS.values()),
                                    target_names=list(LABELS), sample_weight=weights,
                                    digits=3, zero_division=0))
        print("Image-level confusion matrix (rows actual, columns predicted):")
        print(confusion_matrix(labels[test], predicted, labels=list(LABELS.values())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path, help="Directory containing WheatVision v1 ZIP files")
    evaluate(parser.parse_args().archives)
