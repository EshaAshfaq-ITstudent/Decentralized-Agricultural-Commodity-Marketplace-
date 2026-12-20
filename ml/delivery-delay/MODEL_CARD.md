# Delivery delay model card (Member 4, FR-39)

## Intended use
Advisory delay-risk and duration estimate for a planned shipment, shown to warehouse managers, carriers and buyers on the Shipments page. It never approves, blocks or settles anything. The core trading and settlement flow works when this service is down (the API reports `unavailable` instead of guessing).

## Data: SIMULATED
No licensed public logistics dataset has been verified for AgroTrust (SRS 9.2). `simulate.py` generates 6,000 reproducible shipments over two years from stated rules (distance, weight, night and weekend dispatch, road quality, weather with a July-September monsoon, and a latent carrier reliability that the observed `carrier_delay_rate` only approximates) plus noise. A trip is **delayed** when it takes more than 15% longer than the dispatcher plan (`1 h + distance / 34 km/h`).

**The metrics below measure how well the model recovers these simulated rules. They are not real-world accuracy.** To use real data, supply a CSV with the same columns (`train.py --data your.csv`) and retrain. The artifact records `data_note` so the UI and API can say which kind of data a model was trained on.

## Method
- Chronological split, never shuffled: train 2024-01-01 to 2025-06-01 (4,200), validation to 2025-09-16 (900), test to 2025-12-30 (900). The test set was not used for any choice.
- Classifier: Random Forest (40 trees, depth 8, balanced subsample). The decision threshold (0.60) was chosen on validation to maximise F1, then frozen.
- Regressor: Random Forest (40 trees, depth 9) for trip duration in hours.
- Baselines: majority class; a dispatcher rule ("poor road or severe weather means delayed"); and the planned duration for the regression.
- Serving uses exported JSON trees and numpy only (no pickle), matching the policy in `ml/grain-quality`. A test checks the JSON forest reproduces scikit-learn exactly.

## Held-out results (900 trips, 24.8% delayed)
| Model | Accuracy | Delay precision | Delay recall | Delay F1 |
| --- | ---: | ---: | ---: | ---: |
| Majority class (never delayed) | 0.752 | 0.000 | 0.000 | 0.000 |
| Poor road / severe weather rule | 0.803 | 0.621 | 0.529 | 0.571 |
| Random Forest | 0.832 | 0.664 | 0.655 | 0.659 |

Confusion matrix, rows actual on-time/delayed, columns predicted: `[[603, 74], [77, 146]]`.

| Duration | Mean absolute error |
| --- | ---: |
| Planned hours (naive) | 1.30 h |
| Random Forest | 1.03 h |

Most influential inputs for the classifier: road quality 0.37, weather 0.19, distance 0.16, carrier delay rate 0.14.

## Limitations and failure cases
- Simulated data only (see above). Expect lower and different performance on real carriers.
- Roughly one delayed trip in three is missed at the chosen threshold, and one in three alerts is false.
- The p10-p90 range is the spread across trees, not a calibrated interval: on the test set it contained the true duration only 46% of the time, so treat it as a rough indication of uncertainty.
- Road quality and weather are ordinal inputs typed in by the user. The service uses no live GPS, traffic or weather feed.
- Probabilities are not calibrated.

## Reproduce
```powershell
python -m pip install -r ml/delivery-delay/requirements-api.txt
python ml/delivery-delay/train.py .artifacts/delivery
python -m unittest discover -s ml/delivery-delay -p "test_*.py"
python -m uvicorn api:app --app-dir ml/delivery-delay --host 127.0.0.1 --port 8001
```
`AGROTRUST_DELIVERY_MODEL` points the service at another artifact. Swagger: http://127.0.0.1:8001/docs.
