"""Feature preparation shared by training and the API so they cannot drift apart.

Every feature can be derived by the backend from confirmed chain data (order price, auction reserve,
Escrow events) - no field depends on data the platform does not have.
"""
import numpy as np
import pandas as pd

FEATURES = ["order_value_eth", "price_vs_reserve_pct", "party_cancel_rate", "party_orders_7d", "hours_create_to_fund"]
LOG_FEATURES = ["order_value_eth", "party_orders_7d", "hours_create_to_fund"]


def prep(frame: pd.DataFrame) -> pd.DataFrame:
    out = frame[FEATURES].astype(float).copy()
    for name in LOG_FEATURES:
        out[name] = np.log1p(out[name].clip(lower=0))
    return out
