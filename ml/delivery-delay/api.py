"""Delivery delay inference service (FR-39). Advisory only: it never authorises any transaction."""
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from features import BOUNDS, FEATURES, planned_hours
from forest_json import Forest

LIMITATIONS = ("Advisory estimate. Trained on simulated shipment history unless the artifact says otherwise; "
               "it does not use live GPS, traffic or weather. The p10-p90 range is the spread of the forest's trees, "
               "not a calibrated confidence interval.")


class DeliveryInput(BaseModel):
    distance_km: float = Field(ge=BOUNDS["distance_km"][0], le=BOUNDS["distance_km"][1])
    weight_t: float = Field(ge=BOUNDS["weight_t"][0], le=BOUNDS["weight_t"][1])
    dispatch_hour: int = Field(ge=0, le=23)
    day_of_week: int = Field(ge=0, le=6, description="Monday = 0")
    month: int = Field(ge=1, le=12)
    carrier_delay_rate: float = Field(ge=0, le=1)
    carrier_trips: int = Field(ge=0, le=BOUNDS["carrier_trips"][1])
    road_quality: int = Field(ge=0, le=2, description="0 good, 1 fair, 2 poor")
    weather_severity: int = Field(ge=0, le=2, description="0 clear, 1 moderate, 2 severe")


class DeliveryPrediction(BaseModel):
    status: str = "ok"
    model_version: str
    timestamp: str
    delay_probability: float
    delay_predicted: bool
    risk_level: str
    planned_hours: float
    estimated_hours: float
    estimated_hours_p10: float
    estimated_hours_p90: float
    advisory: bool = True
    data_note: str
    limitations: str = LIMITATIONS


class Model:
    def __init__(self, artifact):
        if artifact.get("features") != FEATURES:
            raise ValueError("Feature list does not match this service")
        self.version = str(artifact["model_version"])
        self.threshold = float(artifact["decision_threshold"])
        if not np.isfinite(self.threshold) or not 0 < self.threshold < 1:
            raise ValueError("Invalid decision threshold")
        self.data_note = str(artifact.get("data_note", "unknown"))
        self.classifier = Forest(artifact["classifier"])
        self.regressor = Forest(artifact["regressor"])

    @classmethod
    def load(cls, path):
        return cls(json.loads(Path(path).read_text(encoding="utf-8")))

    def predict(self, payload: DeliveryInput):
        x = np.asarray([float(getattr(payload, name)) for name in FEATURES])
        probability = self.classifier.probability(x)
        mean, low, high = self.regressor.regress(x)
        level = "high" if probability >= self.threshold else "medium" if probability >= 0.3 else "low"
        return DeliveryPrediction(
            model_version=self.version, timestamp=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            delay_probability=round(probability, 4), delay_predicted=probability >= self.threshold, risk_level=level,
            planned_hours=round(float(planned_hours(payload.distance_km)), 2), estimated_hours=round(mean, 2),
            estimated_hours_p10=round(low, 2), estimated_hours_p90=round(high, 2), data_note=self.data_note)


def create_app(model_path):
    @asynccontextmanager
    async def lifespan(app):
        try:
            app.state.model = Model.load(model_path)
        except (OSError, ValueError, KeyError, json.JSONDecodeError):
            app.state.model = None
        yield

    app = FastAPI(title="AgroTrust Delivery Delay", version="1.0.0", lifespan=lifespan)

    @app.get("/health")
    def health():
        model = app.state.model
        if model is None:
            raise HTTPException(503, {"status": "unavailable", "detail": "Model artifact is unavailable"})
        return {"status": "ready", "model_version": model.version, "data_note": model.data_note}

    @app.post("/predict/delivery", response_model=DeliveryPrediction)
    def predict(payload: DeliveryInput):
        model = app.state.model
        if model is None:  # core trading and settlement continue without ML (SRS 9.3)
            raise HTTPException(503, {"status": "unavailable", "detail": "Model artifact is unavailable"})
        return model.predict(payload)

    return app


app = create_app(Path(os.environ.get("AGROTRUST_DELIVERY_MODEL", ".artifacts/delivery/delivery-model.json")))
