"""Version-specific advisory review band selected on grouped validation."""
MODEL_VERSION = "wheatvision-logreg-v1"
REVIEW_LOW = 0.275
REVIEW_HIGH = 0.725


def needs_manual_review(model_version, score):
    return model_version == MODEL_VERSION and REVIEW_LOW <= score <= REVIEW_HIGH
