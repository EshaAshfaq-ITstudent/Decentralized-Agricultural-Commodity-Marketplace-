"""FastAPI inference for price forecast. Run: uvicorn app:app --port 8000"""
import os, datetime as dt
import numpy as np, pandas as pd, joblib
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from train import featurize, FEATURES

app = FastAPI(title="AgroTrust price forecast")
PATH = os.path.join(os.path.dirname(__file__), "models", "price_model.joblib")

def _load():
    return joblib.load(PATH) if os.path.exists(PATH) else None
ART = _load()

class Req(BaseModel):
    crop: str = "WHEAT"
    market: str = "Karachi"
    history: list[float] = Field(..., description="most recent daily prices, oldest first (>= 35)")
    horizon_days: int = Field(7, ge=1, le=14)

@app.get("/health")
def health():
    return {"model_loaded": ART is not None, "version": ART["meta"]["version"] if ART else None}

@app.post("/predict/price")
def predict(r: Req):
    if ART is None:
        return JSONResponse(status_code=503, content={"status": "unavailable", "reason": "model not trained"})
    if len(r.history) < 35:
        return JSONResponse(status_code=422, content={"status": "unavailable", "reason": "need at least 35 price points"})
    model, meta = ART["model"], ART["meta"]
    hist = list(r.history); out = []; today = pd.Timestamp(dt.date.today())
    for h in range(1, r.horizon_days + 1):
        day = today + pd.Timedelta(days=h)
        idx = pd.date_range(end=day, periods=len(hist) + 1)
        s = pd.Series(hist + [np.nan], index=idx)
        x = featurize(s, idx).iloc[[-1]][FEATURES]
        p = float(model.predict(x)[0]); hist.append(p)
        band = 1.96 * meta["residual_std"] * np.sqrt(h)              # widens with horizon (rough, not calibrated)
        out.append({"date": str(day.date()), "price": round(p, 1), "low": round(p - band, 1), "high": round(p + band, 1)})
    return {"status": "ok", "model_version": meta["version"], "timestamp": dt.datetime.utcnow().isoformat() + "Z",
            "crop": r.crop, "market": r.market, "predictions": out,
            "limitations": "Approximate 95% band from validation residuals; forecasts are uncertain."
                           + (" Model trained on SIMULATED data." if meta["simulated_data"] else "")}
