"""FastAPI inference service: POST /predict/risk. Run: uvicorn api:app --port 8003
Output is ADVISORY ONLY: it never authorizes, blocks or moves funds."""
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from features import prep

ARTIFACT = Path(__file__).parent / "model_artifacts" / "risk_model.joblib"
app = FastAPI(title="AgroTrust transaction risk service (Member 3)", version="1.0.0")
_bundle = None
_load_error: Optional[str] = None


def _load():
    global _bundle, _load_error
    try:
        _bundle, _load_error = joblib.load(ARTIFACT), None
    except Exception as exc:  # report "unavailable" rather than crash (SRS 9.3)
        _bundle, _load_error = None, f"{type(exc).__name__}: {exc}"


_load()


class RiskRequest(BaseModel):
    order_id: Optional[str] = None
    order_value_eth: float = Field(ge=0)
    price_vs_reserve_pct: float = Field(ge=-100, le=100000)
    party_cancel_rate: float = Field(ge=0, le=1)
    party_orders_7d: int = Field(ge=0)
    hours_create_to_fund: float = Field(ge=0)


class RiskResponse(BaseModel):
    status: str
    model_version: Optional[str] = None
    timestamp: str
    order_id: Optional[str] = None
    risk_score: Optional[float] = None
    flagged: Optional[bool] = None
    reason_indicators: List[str] = []
    note: str = "Advisory score for human review. Not proof of fraud; it never moves funds."


@app.get("/health")
def health():
    return {"status": "ok" if _bundle else "unavailable", "model_version": _bundle["version"] if _bundle else None, "error": _load_error}


@app.post("/predict/risk", response_model=RiskResponse)
def predict_risk(req: RiskRequest):
    now = datetime.now(timezone.utc).isoformat()
    if _bundle is None:
        return RiskResponse(status="unavailable", timestamp=now, order_id=req.order_id,
                            note="Risk model unavailable; trading and settlement continue without it.")
    row = pd.DataFrame([{name: getattr(req, name) for name in _bundle["features"]}])
    prepped = prep(row)
    raw = float(-_bundle["model"].score_samples(_bundle["scaler"].transform(prepped))[0])
    scale = _bundle["score_scale"]
    span = max(scale["anomaly_median"] - scale["normal_median"], 1e-6)
    score = float(np.clip(25 + 50 * (raw - scale["normal_median"]) / span, 0, 100))
    reasons = []
    for name in _bundle["features"]:
        z = (float(prepped[name].iloc[0]) - _bundle["train_means"][name]) / (_bundle["train_stds"][name] or 1.0)
        if abs(z) >= 3:
            reasons.append(f"{name} unusual ({'high' if z > 0 else 'low'}, {abs(z):.1f} std dev from normal)")
    return RiskResponse(status="ok", model_version=_bundle["version"], timestamp=now, order_id=req.order_id,
                        risk_score=round(score, 1), flagged=bool(raw > scale["threshold_raw"]), reason_indicators=reasons)
