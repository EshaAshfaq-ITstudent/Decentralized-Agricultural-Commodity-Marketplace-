"""Local advisory wheat quality inference."""
from contextlib import asynccontextmanager
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import os

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel
from scipy.special import expit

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


def predict(model, payload):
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
    damage = float(expit(features @ model.weights + model.bias))
    return Prediction(label="damage" if damage > 0.5 else "healthy",
                      confidence=max(damage, 1 - damage), damage_score=damage,
                      model_version=model.version, review_required=needs_manual_review(model.version, damage))


def create_app(model_path):
    @asynccontextmanager
    async def lifespan(app):
        try:
            app.state.model = Model.load(model_path)
        except (OSError, ValueError, KeyError):
            app.state.model = None
        yield

    app = FastAPI(title="AgroTrust Grain Quality", version="1.1.0", lifespan=lifespan)
    app.add_middleware(PredictionUploadLimit, max_bytes=MAX_BYTES + 64 * 1024)

    @app.get("/health")
    def health():
        model = app.state.model
        if model is None:
            raise HTTPException(503, "Model artifact is unavailable")
        return {"status": "ready", "model_version": model.version}

    @app.post("/predict", response_model=Prediction)
    def classify(image: UploadFile = File(...)):
        model = app.state.model
        if model is None:
            raise HTTPException(503, "Model artifact is unavailable")
        payload = image.file.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise HTTPException(413, "Image exceeds 5 MiB")
        return predict(model, payload)

    return app


app = create_app(Path(os.environ.get("AGROTRUST_MODEL", ".artifacts/quality-model.npz")))
