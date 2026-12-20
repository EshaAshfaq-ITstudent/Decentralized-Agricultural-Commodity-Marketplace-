"""Reproducible SIMULATED shipment history. Replace with real carrier data when available.

No licensed public logistics dataset has been verified for AgroTrust (SRS 9.2). This generator encodes
plausible rules (longer, heavier, rainy, poor-road, night, unreliable-carrier trips run late) plus noise and a
monsoon season, so the pipeline, split and evaluation can be built and tested. Metrics measured on this data
describe how well the model recovers these simulated rules. They are NOT real-world accuracy.
"""
import argparse
import csv
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np

from features import DELAY_TOLERANCE, planned_hours

COLUMNS = ["dispatched_at", "distance_km", "weight_t", "dispatch_hour", "day_of_week", "month",
           "carrier_delay_rate", "carrier_trips", "road_quality", "weather_severity",
           "planned_hours", "actual_hours", "delayed"]


def simulate(n=6000, seed=2026):
    rng = np.random.default_rng(seed)
    start = datetime(2024, 1, 1)
    # Carrier reliability is a latent trait; the observed delay rate is a noisy proxy for it.
    latent = rng.beta(2, 6, size=40)
    rows = []
    moments = np.sort(rng.uniform(0, 730 * 24, size=n))  # chronological order matters for the split
    for hours in moments:
        when = start + timedelta(hours=float(hours))
        carrier = rng.integers(0, 40)
        distance = float(np.clip(rng.lognormal(5.2, 0.8), 15, 1800))
        weight = float(np.clip(rng.normal(18, 8), 2, 40))
        monsoon = when.month in (7, 8, 9)
        weather = int(rng.choice(3, p=[.35, .35, .30] if monsoon else [.70, .24, .06]))
        road = int(rng.choice(3, p=[.50, .35, .15]))
        trips = int(rng.integers(5, 400))
        observed = float(np.clip(latent[carrier] + rng.normal(0, 0.05), 0, 1))
        speed = 52.0 * (1, .88, .68)[road] * (1, .92, .75)[weather]
        if when.hour >= 21 or when.hour < 5:
            speed *= 0.9
        if when.weekday() >= 5:
            speed *= 0.95
        plan = float(planned_hours(distance))
        base = 1.0 + weight / 60 + distance / speed
        actual = base * (1 + latent[carrier] * 0.6) * float(rng.lognormal(0, 0.12))
        rows.append([when.isoformat(timespec="minutes"), round(distance, 1), round(weight, 1), when.hour,
                     when.weekday(), when.month, round(observed, 3), trips, road, weather,
                     round(plan, 2), round(actual, 2), int(actual > plan * (1 + DELAY_TOLERANCE))])
    return rows


def write_csv(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(COLUMNS)
        writer.writerows(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--rows", type=int, default=6000)
    parser.add_argument("--seed", type=int, default=2026)
    args = parser.parse_args()
    write_csv(args.output, simulate(args.rows, args.seed))
    print(f"Wrote {args.rows} SIMULATED shipments to {args.output}")
