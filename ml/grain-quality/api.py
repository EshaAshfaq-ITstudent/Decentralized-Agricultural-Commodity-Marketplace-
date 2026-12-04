"""Local advisory wheat quality inference."""
from contextlib import asynccontextmanager
import logging
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import os

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel
from scipy.special import expit

from experimental_cnn import ExperimentalCnn
from review_policy import needs_manual_review
from upload_limit import PredictionUploadLimit
from image_features import rgb_image, thumbnail_features

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 12_000_000
FORMATS = {"JPEG", "PNG", "WEBP"}


class Prediction(BaseModel):
    label: str
    confidence: float
    damage_score: float
    model_version: str
    advisory: bool = True
    review_required: bool = False
    experimental: bool = False
    comparison: "Prediction | None" = None


@dataclass(frozen=True)
class Model:
    weights: np.ndarray
    bias: float
    version: str

    @classmethod
    def load(cls, path):
        with np.load(path, allow_pickle=False) as data:
            weights = data["weights"]
            bias = float(data["bias"])
            version = str(data["version"])
            if (weights.shape != (1728,) or not np.isfinite(weights).all()
                    or not np.isfinite(bias) or not version
                    or str(data["preprocessing"]) != "rgb-pad24-v1"):
                raise ValueError("Invalid model artifact")
            return cls(weights, bias, version)


def decode_features(payload):
    try:
        with Image.open(BytesIO(payload)) as image:
            if image.format not in FORMATS or getattr(image, "is_animated", False):
                raise HTTPException(415, "Upload a single JPEG, PNG or WebP image")
            if image.width * image.height > MAX_PIXELS:
                raise HTTPException(413, "Image exceeds 12 megapixels")
            features = thumbnail_features(rgb_image(image))
    except Image.DecompressionBombError as error:
        raise HTTPException(413, "Image exceeds the pixel limit") from error
    except (UnidentifiedImageError, OSError, ValueError) as error:
        raise HTTPException(415, "Image could not be decoded") from error
    return features


def predict(model, payload, cnn=None):
    features = decode_features(payload)
    damage = float(expit(features @ model.weights + model.bias))
    comparison = None
    if cnn is not None:
        try:
            score = cnn.damage_score(features)
        except (RuntimeError, ValueError) as error:
            raise HTTPException(503, "Experimental CNN inference failed") from error
        comparison = Prediction(label="damage" if score > 0.5 else "healthy",
                                confidence=max(score, 1-score), damage_score=score,
                                model_version=cnn.version, experimental=True, review_required=True)
    return Prediction(label="damage" if damage > 0.5 else "healthy",
                      confidence=max(damage, 1 - damage), damage_score=damage,
                      model_version=model.version, review_required=needs_manual_review(model.version, damage), comparison=comparison)


def create_app(model_path, cnn_path=None):
    @asynccontextmanager
    async def lifespan(app):
        try:
            app.state.model = Model.load(model_path)
        except (OSError, ValueError, KeyError):
            app.state.model = None
        app.state.cnn = None
        if cnn_path:
            try:
                app.state.cnn = ExperimentalCnn(cnn_path)
            except (ImportError, OSError, ValueError, KeyError, RuntimeError):
                logging.getLogger(__name__).warning("Experimental CNN checkpoint unavailable")
        yield

    app = FastAPI(title="AgroTrust Grain Quality", version="1.1.0", lifespan=lifespan)
    app.add_middleware(PredictionUploadLimit, max_bytes=MAX_BYTES + 64 * 1024)

    @app.get("/health")
    def health():
        model = app.state.model
        if model is None:
            raise HTTPException(503, "Model artifact is unavailable")
        return {"status": "ready", "model_version": model.version, "experimental_cnn": app.state.cnn is not None}

    @app.post("/predict", response_model=Prediction, response_model_exclude_none=True)
    def classify(image: UploadFile = File(...), compare: bool = False):
        model = app.state.model
        if model is None:
            raise HTTPException(503, "Model artifact is unavailable")
        payload = image.file.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise HTTPException(413, "Image exceeds 5 MiB")
        if compare and app.state.cnn is None:
            raise HTTPException(503, "Experimental CNN is unavailable. Switch off comparison to use the default model.")
        return predict(model, payload, cnn=app.state.cnn if compare else None)

    return app


app = create_app(Path(os.environ.get("AGROTRUST_MODEL", ".artifacts/quality-model.npz")), os.environ.get("AGROTRUST_CNN_MODEL"))
