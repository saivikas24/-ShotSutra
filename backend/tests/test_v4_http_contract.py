"""V4 FastAPI contracts with a mocked lifespan and no real model loading."""

import asyncio
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

pytestmark = pytest.mark.usefixtures("signed_project")


from backend.app import main as api
from backend.app.models.cricshot_v4 import CLASSES
from backend.app.services.video import VIDEO_DECODE_ERROR, VideoError, VideoValidationError, validate_video_duration
from backend.tests.test_http_contract import exchange, uploads


UPLOAD = ("video", "clip.avi", b"fake video")


@pytest.fixture
def services(monkeypatch):
    monkeypatch.delenv("SHOTSUTRA_MODEL_VERSION", raising=False)
    monkeypatch.delenv("SHOTSUTRA_DEVICE", raising=False)
    monkeypatch.setattr(api, "active_model_version", "v3")
    monkeypatch.setattr(api, "v4_pipeline", None)
    monkeypatch.setattr(api, "inference_lock", asyncio.Lock())
    monkeypatch.setattr("torch.cuda.is_available", lambda: False)
    legacy = SimpleNamespace(is_loaded=True, device="cpu", load_model=Mock(), predict=Mock())
    monkeypatch.setattr(api, "inference_service", legacy)
    monkeypatch.setattr(api, "InferenceService", lambda: SimpleNamespace(is_loaded=False, device=None))
    mock = SimpleNamespace(device="cpu", initialize=Mock(), close=Mock(), predict=Mock())
    factory = Mock(return_value=mock)
    monkeypatch.setattr(api, "V4Pipeline", factory)
    return legacy, mock, factory


def test_v3_rollback_starts_only_v3(services, monkeypatch, uploads):
    legacy, mock, factory = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", "v3")

    async def check():
        async with api.lifespan(api.app):
            assert await exchange("/api/health") == (
                200, {"status": "healthy", "model_loaded": True, "device": "cpu"},
            )
            status, health = await exchange("/api/v4/health")
            assert status == 503 and health == {
                "model_version": "v4", "active_model_version": "v3", "status": "inactive",
                "model_loaded": False, "device": None, "checkpoint_epoch": None, "grad_cam_available": False,
            }
            status, body = await exchange("/api/v4/predict", upload=UPLOAD)
            assert status == 503 and "V4 is inactive" in body["detail"]
        assert not api.inference_service.is_loaded

    asyncio.run(check())
    legacy.load_model.assert_called_once()
    factory.assert_not_called()
    mock.predict.assert_not_called()
    uploads.assert_not_called()


def test_v3_explicit_cuda_preserves_legacy_health_contract(services, monkeypatch):
    legacy, _, factory = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", "v3")
    monkeypatch.setenv("SHOTSUTRA_DEVICE", "cuda:0")
    monkeypatch.setattr("torch.cuda.is_available", lambda: True)
    monkeypatch.setattr("torch.cuda.device_count", lambda: 1)
    legacy.device = "cuda"

    async def check():
        async with api.lifespan(api.app):
            assert await exchange("/api/health") == (
                200, {"status": "healthy", "model_loaded": True, "device": "cuda"},
            )

    asyncio.run(check())
    legacy.load_model.assert_called_once()
    factory.assert_not_called()


def test_v4_success_and_legacy_routes_inactive(services, monkeypatch, uploads):
    legacy, mock, factory = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", "v4")
    monkeypatch.setenv("SHOTSUTRA_DEVICE", "cpu")
    scores = tuple((i + 1) / 120 for i in range(15))
    top5 = tuple(SimpleNamespace(class_name=CLASSES[i], class_index=i, score=scores[i])
                 for i in range(14, 9, -1))

    def predict(path):
        assert Path(path).read_bytes() == UPLOAD[2]
        return SimpleNamespace(
            prediction=SimpleNamespace(predicted=top5[0], top5=top5, probabilities=scores,
                                       checkpoint_epoch=20, device="cpu", precision="cpu_fp32"),
            preprocessed=SimpleNamespace(requested_indices=tuple(range(12)), valid_frame_count=10, samples=[None] * 15),
            total_processing_ms=8000.0, preprocessing_ms=7300.5, classification_ms=699.5,
        )

    mock.predict.side_effect = predict

    async def check():
        async with api.lifespan(api.app):
            assert await exchange("/api/v4/health") == (200, {
                "model_version": "v4", "active_model_version": "v4", "status": "healthy",
                "model_loaded": True, "device": "cpu", "checkpoint_epoch": 20, "grad_cam_available": False,
            })
            for route, upload in [("/api/health", None), ("/api/predict", UPLOAD), ("/api/explain", UPLOAD)]:
                status, error = await exchange(route, upload=upload)
                assert status == 503 and "V3 is inactive" in error["detail"]
            status, body = await exchange("/api/v4/predict", upload=UPLOAD)
            assert status == 200
            assert body == {
                "top_class": CLASSES[14], "top_score": scores[14],
                "top5": [vars(score) for score in top5],
                "all_scores": [{"class_name": name, "class_index": i, "score": scores[i]}
                               for i, name in enumerate(CLASSES)],
                "model_version": "v4", "checkpoint_epoch": 20, "device": "cpu", "precision": "cpu_fp32",
                "tta_method": "original_horizontal_flip_probability_mean", "sampled_frame_count": 12,
                "valid_frame_count": 10, "input_frame_count": 15, "processing_time_ms": 8000.0,
                "preprocessing_ms": 7300.5, "classification_ms": 699.5, "grad_cam_available": False,
            }
        assert (await exchange("/api/v4/health"))[1]["status"] == "not_ready"
        assert (await exchange("/api/v4/predict", upload=UPLOAD))[0] == 503

    asyncio.run(check())
    factory.assert_called_once_with(device="cpu")
    mock.initialize.assert_called_once_with(allow_trusted_deserialization=True)
    mock.close.assert_called_once()
    mock.predict.assert_called_once()
    legacy.load_model.assert_not_called()
    legacy.predict.assert_not_called()
    uploads.assert_called_once()


@pytest.mark.parametrize(("device_setting", "expected"), [(None, "cpu"), ("auto", "cuda:0"), ("cuda:0", "cuda:0")])
def test_v4_default_and_device_overrides_on_cuda_host(services, monkeypatch, device_setting, expected):
    legacy, mock, factory = services
    monkeypatch.setattr("torch.cuda.is_available", lambda: True)
    monkeypatch.setattr("torch.cuda.device_count", lambda: 1)
    if device_setting is not None:
        monkeypatch.setenv("SHOTSUTRA_DEVICE", device_setting)
    mock.device = expected
    mock.grad_cam_available = expected == "cpu"

    async def check():
        async with api.lifespan(api.app):
            status, health = await exchange("/api/v4/health")
            assert status == 200 and health["active_model_version"] == "v4"
            assert health["device"] == expected
            assert health["grad_cam_available"] is (expected == "cpu")
            assert (await exchange("/api/health"))[0] == 503

    asyncio.run(check())
    factory.assert_called_once_with(device=expected)
    mock.initialize.assert_called_once()
    legacy.load_model.assert_not_called()


@pytest.mark.parametrize(("upload", "status"), [
    (("wrong_field", "clip.avi", b"video"), 422),
    (("video", "clip.txt", b"video"), 400),
    (("video", "clip.avi", b""), 400),
    (UPLOAD, 413),
])
def test_shared_upload_validation(services, monkeypatch, uploads, upload, status):
    _, mock, _ = services
    monkeypatch.setattr(api, "active_model_version", "v4")
    monkeypatch.setattr(api, "v4_pipeline", mock)
    monkeypatch.setattr(api, "MAX_UPLOAD_SIZE_BYTES", 4)
    assert asyncio.run(exchange("/api/v4/predict", upload=upload))[0] == status
    mock.predict.assert_not_called()


@pytest.mark.parametrize(("error", "status", "detail"), [
    (VideoError("No valid striker crops survived V4 preprocessing."), 400,
     "No usable striker crop was detected in the video."),
    (VideoError(r"Decoder failed at C:\Private Directory\clip.avi"), 400,
     "The video could not be processed. Check its format, duration and dimensions."),
    (VideoValidationError(VIDEO_DECODE_ERROR), 400, VIDEO_DECODE_ERROR),
    (VideoError("V4 predictor did not honor the requested device and precision."), 500,
     "An internal error occurred while processing the video."),
    (RuntimeError(r"C:\Private Directory\model.pth"), 500,
     "An internal error occurred while processing the video."),
])
def test_prediction_errors_are_sanitized_and_upload_removed(services, monkeypatch, uploads, error, status, detail):
    _, mock, _ = services
    monkeypatch.setattr(api, "active_model_version", "v4")
    monkeypatch.setattr(api, "v4_pipeline", mock)
    mock.predict.side_effect = error
    assert asyncio.run(exchange("/api/v4/predict", upload=UPLOAD)) == (status, {"detail": detail})
    assert not api.inference_lock.locked()


def test_duration_validation_message_reaches_v4_client(services, monkeypatch, uploads):
    _, mock, _ = services
    monkeypatch.setattr(api, "active_model_version", "v4")
    monkeypatch.setattr(api, "v4_pipeline", mock)
    mock.predict.side_effect = lambda _: validate_video_duration(501, 25)
    assert asyncio.run(exchange("/api/v4/predict", upload=UPLOAD)) == (
        400, {"detail": "Video duration exceeds 20 seconds."},
    )


def test_cancelled_v4_worker_keeps_ownership_until_exit(services, monkeypatch, uploads):
    _, mock, _ = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", "v4")
    entered, release = Event(), Event()
    paths = []

    def predict(path):
        paths.append(Path(path))
        entered.set()
        assert release.wait(5)
        assert paths[0].read_bytes() == UPLOAD[2]
        raise VideoError("No valid striker crops survived V4 preprocessing.")

    mock.predict.side_effect = predict

    async def check():
        async with api.lifespan(api.app):
            task = asyncio.create_task(exchange("/api/v4/predict", upload=UPLOAD))
            try:
                assert await asyncio.to_thread(entered.wait, 5)
                task.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await task
                assert paths[0].exists()
                status, error = await exchange("/api/v4/predict", upload=UPLOAD)
                assert status == 503 and "busy" in error["detail"]
                mock.close.assert_not_called()
                uploads.assert_called_once()
            finally:
                release.set()
        assert not paths[0].exists()
        assert not api.inference_lock.locked()
        mock.close.assert_called_once()

    asyncio.run(check())


@pytest.mark.parametrize("version", ["v3", "v4"])
def test_explicit_cuda_unavailable_never_falls_back(services, monkeypatch, version):
    legacy, _, factory = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", version)
    monkeypatch.setenv("SHOTSUTRA_DEVICE", "cuda:0")

    async def check():
        with pytest.raises(ValueError, match="Explicit CUDA device cuda:0 is unavailable"):
            async with api.lifespan(api.app):
                pytest.fail("unavailable device reached startup")

    asyncio.run(check())
    factory.assert_not_called()
    legacy.load_model.assert_not_called()


def test_v4_initialization_failure_closes_pipeline_without_fallback(services, monkeypatch):
    legacy, mock, factory = services
    monkeypatch.setenv("SHOTSUTRA_MODEL_VERSION", "v4")
    monkeypatch.setenv("SHOTSUTRA_DEVICE", "cuda")
    monkeypatch.setattr("torch.cuda.is_available", lambda: True)
    monkeypatch.setattr("torch.cuda.device_count", lambda: 1)
    mock.initialize.side_effect = RuntimeError(r"missing C:\Private Directory\epoch_020.pth")

    async def check():
        with pytest.raises(RuntimeError, match=r"^Startup failure: unable to initialize ShotSutra v4\.$"):
            async with api.lifespan(api.app):
                pytest.fail("failed pipeline reached ready state")
        assert (await exchange("/api/v4/health"))[1]["status"] == "not_ready"

    asyncio.run(check())
    factory.assert_called_once_with(device="cuda:0")
    mock.close.assert_called_once()
    legacy.load_model.assert_not_called()
