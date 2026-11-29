# ShotSutra

ShotSutra is a cricket batting-shot analysis and learning application. A React and TypeScript web client sends user-selected clips to a FastAPI backend. The backend classifies batting shots with the V3 or V4 pipeline. Supabase provides email authentication and stores optional, user-owned profile and analysis-history metadata.

## Features

- Guest video analysis with explicit opt-in for Detection Studio and AI Vision where supported.
- V3 and V4 prediction routes, ranked shot results and playback-linked frame explanations.
- Cricket shot guides, a Cricket Learning Hub and a responsive web interface.
- Optional Supabase accounts, profile settings and analysis history. Saving a result requires an explicit user action. Uploaded videos are not stored in analysis history.
- PostgreSQL row-level security scopes profile and analysis records to their owner.

## Architecture

- **Frontend:** React 18, TypeScript and Vite. The Vite development server proxies `/api` to FastAPI at `127.0.0.1:8000`.
- **Backend:** FastAPI and Uvicorn. V4 is the default and runs on CPU unless configured otherwise. One worker is recommended because model state and request locks are process-local.
- **Authentication and data:** Supabase Auth uses PKCE email/password and email OTP. Supabase Postgres stores profiles and analysis metadata under RLS policies.
- **Models:** V3 classifier and V4 classifier plus player, bat and segmentation components are provisioned separately. Model artifacts and datasets are intentionally excluded from this repository.

## Recorded V4 benchmark

The benchmark report records runs on Windows 11 with Python 3.13.1. The V4 CPU run reported about 2.4 seconds for initialization, a 2,492 MiB peak process working set and warm prediction times from about 7.3 to 8.2 seconds. These are observations from the recorded machine and clip, not hosting guarantees.

The recorded V4 test results were **76.45% test accuracy** and **75.52% macro F1**. The benchmark's comparison with its reference path matched top-1 and ordered top-5 labels in the listed runs. It also reported different crop geometry, classifier RGB inputs and non-zero probability differences. Treat these metrics as results from the project's recorded evaluation, not proof of pixel-identical preprocessing or universal model accuracy. Detailed local research artifacts and model weights are not included in the public repository.

## Requirements

- Python 3.13 is the recorded backend environment. A backend runtime manifest is provided at [`backend/requirements.txt`](backend/requirements.txt). Linux, ARM and clean-machine installation have not been verified.
- Node.js 22 or newer and npm.
- A compatible V3 or V4 model provisioning set described below.
- A Supabase project for account features. Guest UI and local API development still require a provisioned model.

## Local setup

### 1. Provision model artifacts separately

Do not download or copy dataset clips, extracted frames, checkpoints or detection weights from an unapproved source. Obtain artifacts only through a separately authorized project process and retain their license and provenance records.

The V4 loader expects four local files, including:

- `research_v4/weights/Player_Detection_V4.pt`
- `research_v4/weights/Bat_Detection_Model.pt`
- `research_v4/weights/Striker_Bat_Segmentation_Model.pt`
- `research_v4/runs/classification/v4_b/20261127_171403/epoch_020.pth`

The pipeline checks fixed SHA-256 digests before loading. Use only project-approved artifacts and check expected digests in `backend/app/services/pipeline_v4.py`. V3 uses its configured classifier checkpoint. Dataset, extracted frames, local videos and model artifacts are excluded from GitHub. Some detector weights may deserialize Python objects, so provision only trusted files and keep them read-only.

### 2. Set up and run the backend

From the repository root in PowerShell:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

For CPU-only systems, select matching CPU PyTorch and TorchVision wheels using official PyTorch installation instructions. The recorded Windows benchmark used a CUDA-tagged Torch build even for its CPU run. The pins record observed package versions and do not select the right hardware wheel for every platform.

Start V4 on CPU:

```powershell
$env:SHOTSUTRA_MODEL_VERSION = "v4"
$env:SHOTSUTRA_DEVICE = "cpu"
.\.venv\Scripts\python.exe -B -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --workers 1
```

The server loads the selected model at startup and fails if required artifacts are absent or fail hash checks. Readiness is available at `/api/v4/health`. Select V3 with `SHOTSUTRA_MODEL_VERSION=v3` and a supported device as documented in [`docs/local_configuration.md`](docs/local_configuration.md).

### 3. Configure Supabase for the frontend

Copy `frontend/.env.example` to `frontend/.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to browser-safe values from the approved Supabase project. Keep Google sign-in and public email registration disabled unless separately approved and verified. Never put service-role keys, database passwords or other privileged credentials in `VITE_*` variables.

Set the backend process variable `SUPABASE_URL` to the same Supabase project URL. The backend uses the project's public JWKS endpoint to verify user access tokens. Do not set a service-role key or JWT signing secret in the backend for this flow. Without `SUPABASE_URL`, protected inference requests fail closed.

Follow [`docs/authentication_setup.md`](docs/authentication_setup.md) for Supabase redirect URLs, email OTP templates, confirmation settings, RLS assumptions and same-browser PKCE fallback limitations. Supabase configuration is not included and must be verified in the target project.

### 4. Run the frontend

In another PowerShell terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open the local Vite URL printed by the command, normally `http://localhost:5173`. Vite proxies `/api` to the local backend. `VITE_SHOTSUTRA_MODEL_VERSION` defaults to V4 and must match the backend if overridden.

Build for static hosting with:

```powershell
npm run build
```

## Tests

Focused backend tests run from the repository root:

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests --basetemp .pytest-tmp -p no:cacheprovider
```

Frontend tests run from `frontend`:

```powershell
node --test tests/*.test.cjs tests/*.test.mjs
npm run build
```

The V3-only `backend/test_api.py` is an opt-in smoke test requiring a checkpoint and local clip. Routine test suites use mocks and generated test inputs. Do not run the smoke script against private accounts or unapproved clips.

## Current limitations

- FastAPI inference requires a valid Supabase user access token for prediction, explanation and model-health routes. Guest UI does not grant anonymous inference access.
- Inference is CPU intensive and serialized per backend process. Uploads default to a maximum of 52.4288 MB (52,428,800 bytes). Clips can be up to 20 seconds and 1920 × 1080 pixels in either orientation. Video frame count is limited. Upload reading has a deadline, but native decoding and inference do not have a hard process timeout.
- The API is for local development and supervised demonstrations. It has not been established as an unrestricted public service. Public release still needs access controls, host isolation and resource budgets, privacy and retention decisions, and licensing clearance.
- The CricShot10k dataset has non-commercial research restrictions documented by its source. Rights to deploy the trained classifiers and third-party detection weights have not been established. Ultralytics licensing obligations also require review. Do not distribute clips, extracted frames or model files with this code.
- A source release does not itself grant rights to datasets, model weights, broadcast footage, player likenesses or third-party media.

## Project documentation

See [`docs/local_configuration.md`](docs/local_configuration.md), [`docs/authentication_setup.md`](docs/authentication_setup.md), [`docs/deployment_readiness.md`](docs/deployment_readiness.md) and [`docs/image_credits.md`](docs/image_credits.md) for configuration, authentication, deployment limits and media attribution. Detailed local research artifacts, including benchmark reports, are omitted from the public repository along with datasets and model weights.
