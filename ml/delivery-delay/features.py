"""Shared feature definitions for training and serving (delivery delay model)."""
import numpy as np

FEATURES = ["distance_km", "weight_t", "dispatch_hour", "day_of_week", "month",
            "carrier_delay_rate", "carrier_trips", "road_quality", "weather_severity"]
# Ordinal codes: road_quality 0=good 1=fair 2=poor; weather_severity 0=clear 1=moderate 2=severe.
BOUNDS = {"distance_km": (1, 3000), "weight_t": (0.1, 60), "dispatch_hour": (0, 23), "day_of_week": (0, 6),
          "month": (1, 12), "carrier_delay_rate": (0, 1), "carrier_trips": (0, 100000),
          "road_quality": (0, 2), "weather_severity": (0, 2)}
PLANNED_SPEED_KMH = 34.0
LOADING_HOURS = 1.0
DELAY_TOLERANCE = 0.15  # a trip is "delayed" when it takes more than 15% longer than planned


def planned_hours(distance_km):
    """Deterministic plan a dispatcher would make without ML. Also the naive regression baseline."""
    return LOADING_HOURS + np.asarray(distance_km, dtype=float) / PLANNED_SPEED_KMH


def to_matrix(rows):
    return np.asarray([[float(row[name]) for name in FEATURES] for row in rows], dtype=np.float64)
