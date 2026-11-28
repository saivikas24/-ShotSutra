"""
Opt-in V3 smoke script that loads the real checkpoint and reads a dataset clip.
Set SHOTSUTRA_MODEL_VERSION=v3 before running this script.
Routine checkpoint-free HTTP tests live in backend/tests/.
"""

import asyncio
import io
import sys
from pathlib import Path
from unittest.mock import patch

# Add project root to sys.path
PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from fastapi import HTTPException, Response, UploadFile
from starlette.datastructures import Headers
from backend.app.config import ModelSettings
from backend.app.main import (
    app,
    get_classes,
    health_check,
    lifespan,
    predict_shot,
)


async def main():
    if ModelSettings.from_environment().version != "v3":
        raise SystemExit("This smoke script requires SHOTSUTRA_MODEL_VERSION=v3.")

    print("=" * 60, flush=True)
    print("SHOTSUTRA BACKEND API - TEST SUITE", flush=True)
    print("=" * 60, flush=True)

    print("\n[Lifespan] Initializing application and loading model...", flush=True)
    async with lifespan(app):
        print("[Lifespan] Application initialized.\n", flush=True)

        # ----------------------------------------------------
        # Test 1: GET /api/health
        # ----------------------------------------------------
        print("--- TEST 1: GET /api/health ---", flush=True)
        response = Response()
        health = await health_check(response)
        print(f"Status: {health.status}", flush=True)
        print(f"Model Loaded: {health.model_loaded}", flush=True)
        print(f"Device: {health.device}", flush=True)
        assert health.status == "healthy", "Health status must be 'healthy'"
        assert health.model_loaded is True, "Model must be loaded"
        assert response.status_code == 200
        assert health.device in {"cpu", "cuda"}
        print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
        # Test 2: GET /api/classes
        # ----------------------------------------------------
        print("--- TEST 2: GET /api/classes ---", flush=True)
        classes_resp = await get_classes()
        print(f"Total Classes Count: {classes_resp.count}", flush=True)
        print(f"Class List (in training order):\n{classes_resp.classes}", flush=True)
        assert classes_resp.count == 15, "Expected 15 classes"
        assert classes_resp.classes[0] == "Cover Drive", "First class should be Cover Drive"
        assert classes_resp.classes[-1] == "Upper Cut", "Last class should be Upper Cut"
        print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
        # Test 3: POST /api/predict (Valid Video)
        # ----------------------------------------------------
        sample_video = PROJECT_ROOT / "dataset" / "extracted" / "Cover Drive" / "Cover Drive" / "vid100_41.avi"
        print("--- TEST 3: POST /api/predict (Valid Video Upload) ---", flush=True)
        print(f"Testing video: {sample_video.name}", flush=True)

        with open(sample_video, "rb") as f:
            content = f.read()

        valid_upload = UploadFile(
            file=io.BytesIO(content),
            filename="vid100_41.avi",
            headers=Headers({"content-type": "video/x-msvideo"}),
        )

        prediction = await predict_shot(valid_upload)
        print(f"Predicted Top Class: {prediction.top_class}", flush=True)
        print(f"Top Score: {prediction.top_score:.6f}", flush=True)
        print("Top 5 Predictions:", flush=True)
        for rank, entry in enumerate(prediction.top5, start=1):
            print(f"  {rank}. {entry.class_name} (index {entry.class_index}): {entry.score:.6f}", flush=True)
        print(f"Processing Time: {prediction.processing_time_ms:.2f} ms", flush=True)
        print(f"Device: {prediction.device}", flush=True)
        print(f"Checkpoint Epoch: {prediction.checkpoint_epoch}", flush=True)

        assert prediction.top_class == "Cover Drive", "Expected Cover Drive prediction"
        assert len(prediction.top5) == 5, "Expected 5 entries in top5"
        assert prediction.device == health.device
        assert prediction.checkpoint_epoch == 7, "Expected epoch 7"
        print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
        # Test 4: POST /api/predict (Invalid Extension)
        # ----------------------------------------------------
        print("--- TEST 4: POST /api/predict (Invalid File Type .txt) ---", flush=True)
        invalid_type_upload = UploadFile(
            file=io.BytesIO(b"Hello cricket world"),
            filename="notes.txt",
            headers=Headers({"content-type": "text/plain"}),
        )
        try:
            await predict_shot(invalid_type_upload)
            raise AssertionError("Should have rejected .txt file!")
        except HTTPException as exc:
            print(f"HTTP Status: {exc.status_code}", flush=True)
            print(f"Error Detail: {exc.detail}", flush=True)
            assert exc.status_code == 400, "Expected HTTP 400 for bad extension"
            print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
        # Test 5: POST /api/predict (Corrupt Non-Video .mp4)
        # ----------------------------------------------------
        print("--- TEST 5: POST /api/predict (Corrupt / Unreadable .mp4) ---", flush=True)
        corrupt_upload = UploadFile(
            file=io.BytesIO(b"RIFF\x00\x00\x00\x00FAKE_NOT_A_REAL_VIDEO"),
            filename="broken_video.mp4",
            headers=Headers({"content-type": "video/mp4"}),
        )
        try:
            await predict_shot(corrupt_upload)
            raise AssertionError("Should have rejected corrupt video!")
        except HTTPException as exc:
            print(f"HTTP Status: {exc.status_code}", flush=True)
            print(f"Error Detail: {exc.detail}", flush=True)
            assert exc.status_code == 400, "Expected HTTP 400 for corrupt video"
            assert "C:\\" not in exc.detail and "Users" not in exc.detail, "Error detail must not leak server paths"
            print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
        # Test 6: POST /api/predict (Empty 0-Byte Video)
        # ----------------------------------------------------
        print("--- TEST 6: POST /api/predict (Empty 0-Byte Video) ---", flush=True)
        empty_upload = UploadFile(
            file=io.BytesIO(b""),
            filename="empty_shot.mp4",
            headers=Headers({"content-type": "video/mp4"}),
        )
        try:
            await predict_shot(empty_upload)
            raise AssertionError("Should have rejected empty file!")
        except HTTPException as exc:
            print(f"HTTP Status: {exc.status_code}", flush=True)
            print(f"Error Detail: {exc.detail}", flush=True)
            assert exc.status_code == 400, "Expected HTTP 400 for empty video"
            print("RESULT: PASS [OK]\n", flush=True)

        # ----------------------------------------------------
    # Test 7: POST /api/predict (Oversized Video)
        # ----------------------------------------------------
        print("--- TEST 7: POST /api/predict (Oversized Video) ---", flush=True)
        oversized_upload = UploadFile(
            file=io.BytesIO(b"12345"),
            filename="large_match.mp4",
            headers=Headers({"content-type": "video/mp4"}),
        )
        try:
            with patch("backend.app.main.MAX_UPLOAD_SIZE_BYTES", 4):
                await predict_shot(oversized_upload)
            raise AssertionError("Should have rejected oversized video!")
        except HTTPException as exc:
            print(f"HTTP Status: {exc.status_code}", flush=True)
            print(f"Error Detail: {exc.detail}", flush=True)
            assert exc.status_code == 413, "Expected HTTP 413 for oversized file"
            print("RESULT: PASS [OK]\n", flush=True)

    print("=" * 60, flush=True)
    print("ALL API ENDPOINT TESTS COMPLETED SUCCESSFULLY!", flush=True)
    print("=" * 60, flush=True)


if __name__ == "__main__":
    asyncio.run(main())
