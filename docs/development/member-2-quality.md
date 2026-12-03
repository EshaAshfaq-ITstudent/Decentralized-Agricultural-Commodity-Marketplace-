# Member 2 quality slice

Issue #8 is stacked on the baseline branch (PR #7). Review and merge the parent first, then retarget this PR to main. The model artifact and source data stay local.

## Decision

Serve the existing grouped logistic regression first. Export only numeric weights, bias, version and preprocessing metadata as NPZ. The API loads the file without pickle, shares image preprocessing with training, and returns advisory scores. The frontend uses Vite's loopback API proxy. A deployment would require a server-side proxy with a request body limit and an authenticated inspector approval workflow.

## Run locally

From the repository root with Python 3.14 and Node.js 24:

```powershell
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r ml/grain-quality/requirements-api.txt
.venv/Scripts/python.exe ml/grain-quality/export_model.py ../wheatvision .artifacts/quality-model.npz
.venv/Scripts/python.exe -m uvicorn api:app --app-dir ml/grain-quality --host 127.0.0.1 --port 8000
```

In another terminal run `npm ci --prefix frontend` and `npm run dev --prefix frontend`. Open http://127.0.0.1:5173. Swagger is at http://127.0.0.1:8000/docs.

Run API tests with `.venv/Scripts/python.exe -m unittest discover -s ml/grain-quality -p test_api.py`. Run the frontend build with `npm run build --prefix frontend`.
