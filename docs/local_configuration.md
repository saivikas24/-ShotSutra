# Local model configuration

ShotSutra defaults to V4 on CPU when the model and device variables are unset. This configuration supports prediction, Detection Studio, and AI Vision. The backend loads only the selected model version.

| Variable | Unset behavior | Explicit options |
| --- | --- | --- |
| `SHOTSUTRA_MODEL_VERSION` | V4 | `v4` or `v3` |
| `SHOTSUTRA_DEVICE` | CPU for V4, auto for V3 | `cpu`, `auto`, `cuda` (alias for `cuda:0`), or `cuda:N` (V3 supports only CUDA device 0) |
| `VITE_SHOTSUTRA_MODEL_VERSION` | V4 | `v4` or `v3`. Match the backend and restart Vite or rebuild after changing it. |

`auto` selects CUDA device 0 when available and CPU otherwise. If a requested CUDA device is unavailable, startup fails. CUDA supports V4 prediction and Detection Studio. AI Vision requires CPU for both versions.

## Default startup

From `C:\ShotSutra` in PowerShell:

```powershell
Remove-Item Env:SHOTSUTRA_MODEL_VERSION, Env:SHOTSUTRA_DEVICE -ErrorAction SilentlyContinue
.\.venv\Scripts\python.exe -B -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --workers 1
```

From `C:\ShotSutra\frontend` in a second PowerShell terminal:

```powershell
Remove-Item Env:VITE_SHOTSUTRA_MODEL_VERSION -ErrorAction SilentlyContinue
npm run dev
```

The V4 API uses `/api/v4/health`, `/api/v4/predict`, and `/api/v4/explain`. The V3 equivalents use `/api/health`, `/api/predict`, and `/api/explain`. Inactive model routes return HTTP 503. `/api/classes` is shared.

## V3 rollback

In the backend terminal set:

```powershell
$env:SHOTSUTRA_MODEL_VERSION = 'v3'
$env:SHOTSUTRA_DEVICE = 'cpu'
```

In the frontend terminal set:

```powershell
$env:VITE_SHOTSUTRA_MODEL_VERSION = 'v3'
```

Then run the same Uvicorn and npm commands without clearing the variables. The opt-in `backend/test_api.py` smoke script is V3-only and uses a real checkpoint and dataset clip. The routine suites use `backend/tests` and `frontend/tests`.
