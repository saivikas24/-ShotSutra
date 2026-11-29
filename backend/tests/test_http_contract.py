"""HTTP contract tests with no server, checkpoint, or dataset access."""

import asyncio
import json
import tempfile
from base64 import b64decode
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

import cv2
import numpy as np
import pytest
from backend.tests.auth_credentials import headers as auth_headers

pytestmark = pytest.mark.usefixtures("signed_project")

import torch
from torch import nn

from backend.app import main as api
from backend.app.services.video import extract_frames
from backend.app.services import inference


EXPECTED_CLASSES = [
    "Cover Drive", "Defensive", "Down The Wicket", "Flick", "Hook",
    "Late Cut", "Lofted Legside", "Lofted Offside", "Pull", "Reverse Sweep",
    "Scoop", "Square Cut", "Straight Drive", "Sweep", "Upper Cut",
]


def request(path, *, upload=None):
    return asyncio.run(exchange(path, upload=upload))


async def exchange(path, *, upload=None):
    """Send one HTTP exchange through ASGI without running the app lifespan."""
    boundary = b"shotsutra-test-boundary"
    if upload is None:
        method, headers, body = "GET", [], b""
    else:
        field, filename, content = upload
        method = "POST"
        headers = [(b"content-type", b"multipart/form-data; boundary=" + boundary)]
        body = (
            b"--" + boundary + b"\r\n"
            + f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'.encode()
            + b"Content-Type: application/octet-stream\r\n\r\n"
            + content + b"\r\n--" + boundary + b"--\r\n"
        )

    scope = {
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "query_string": b"", "headers": headers + [(b"authorization", auth_headers()["Authorization"].encode())],
    }

    async def exchange():
        messages = []
        received = False

        async def receive():
            nonlocal received
            if received:
                return {"type": "http.disconnect"}
            received = True
            return {"type": "http.request", "body": body, "more_body": False}

        async def send(message):
            messages.append(message)

        await api.app(scope, receive, send)
        assert messages[0]["type"] == "http.response.start"
        response_body = b"".join(m["body"] for m in messages if m["type"] == "http.response.body")
        return messages[0]["status"], json.loads(response_body)

    return await exchange()


@pytest.fixture(autouse=True)
def service(monkeypatch):
    service = SimpleNamespace(is_loaded=True, device="cpu", predict=Mock())
    monkeypatch.setattr(api, "active_model_version", "v3")
    monkeypatch.setattr(api, "inference_service", service)
    return service


@pytest.fixture
def uploads(monkeypatch, tmp_path):
    def temporary_upload(**kwargs):
        return tempfile.NamedTemporaryFile(dir=tmp_path, **kwargs)

    factory = Mock(side_effect=temporary_upload)
    monkeypatch.setattr(api, "tempfile", SimpleNamespace(NamedTemporaryFile=factory))
    yield factory
    assert not list(tmp_path.iterdir()), "The API left a temporary upload behind"


def test_health_ready():
    assert request("/api/health") == (200, {"status": "healthy", "model_loaded": True, "device": "cpu"})


def test_health_not_ready(service):
    service.is_loaded = False
    service.device = None
    assert request("/api/health") == (503, {"status": "not_ready", "model_loaded": False, "device": "unknown"})


def test_classes_preserve_training_order():
    assert request("/api/classes") == (200, {"classes": EXPECTED_CLASSES, "count": 15})


def test_missing_multipart_video(service, uploads):
    status, data = request("/api/predict", upload=("other", "clip.mp4", b"clip"))
    assert status == 422
    assert any(error["loc"] == ["body", "video"] for error in data["detail"])
    uploads.assert_not_called()
    service.predict.assert_not_called()


@pytest.mark.parametrize(
    ("filename", "content", "expected_status", "detail", "writes_temp_file"),
    [
        ("clip.txt", b"text", 400, "Unsupported file format", False),
        ("clip.mp4", b"", 400, "empty (0 bytes)", True),
        ("clip.mp4", b"12345", 413, "File size exceeds", True),
    ],
)
def test_upload_validation(monkeypatch, service, uploads, filename, content, expected_status, detail, writes_temp_file):
    monkeypatch.setattr(api, "MAX_UPLOAD_SIZE_BYTES", 4)
    status, data = request("/api/predict", upload=("video", filename, content))
    assert status == expected_status
    assert detail in data["detail"]
    assert uploads.call_count == int(writes_temp_file)
    service.predict.assert_not_called()


@pytest.mark.parametrize(("content", "detail"), [
    (b"not a video", "The file does not match a supported video format."),
    (b"\x00\x00\x00\x0cftypisom", "Could not decode the uploaded video. Try re-exporting the clip."),
])
def test_invalid_video_uses_real_decoder_without_model(service, uploads, content, detail):
    service.predict.side_effect = extract_frames
    status, data = request("/api/predict", upload=("video", "broken.mp4", content))
    assert status == 400
    assert data == {"detail": detail}
    uploads.assert_called_once()
    service.predict.assert_called_once()


def test_decoder_error_sanitizes_paths(service, uploads):
    service.predict.side_effect = api.VideoError(r"Could not read C:\private\clip.mp4")
    assert request("/api/predict", upload=("video", "clip.mp4", b"clip")) == (
        400, {"detail": "Could not read uploaded video"},
    )
    uploads.assert_called_once()


def test_unexpected_inference_error_returns_generic_detail(service, uploads):
    service.predict.side_effect = RuntimeError("private internal detail")
    assert request("/api/predict", upload=("video", "clip.mp4", b"clip")) == (
        500, {"detail": "An internal error occurred while processing the video."},
    )
    uploads.assert_called_once()


def test_prediction_response_schema(service, uploads):
    entries = [
        {"class_name": name, "class_index": index, "score": score}
        for index, (name, score) in enumerate(zip(EXPECTED_CLASSES[:5], [0.6, 0.2, 0.1, 0.07, 0.03]))
    ]
    expected = {
        "top_class": "Cover Drive", "top_score": 0.6, "top5": entries,
        "processing_time_ms": 12.5, "device": "cpu", "checkpoint_epoch": 7,
    }

    def predict(path):
        assert Path(path).read_bytes() == b"clip"
        return SimpleNamespace(**{**expected, "top5": [SimpleNamespace(**entry) for entry in entries]})

    service.predict.side_effect = predict
    assert request("/api/predict", upload=("video", "clip.MP4", b"clip")) == (200, expected)
    uploads.assert_called_once()
    service.predict.assert_called_once()


def test_explain_contract_with_generated_clip(service, uploads, tmp_path):
    class TemporalModel(nn.Module):
        def __init__(self):
            super().__init__()
            self.cnn = nn.Sequential(nn.AvgPool2d(32))

        def forward(self, clip):
            features = self.cnn(clip[0]).mean((1, 2, 3))
            score = 2 + features.mean()
            return torch.cat((score[None], score.new_zeros(14)))[None]

    path = tmp_path.parent / "p0503-source.avi"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 20, (704, 400))
    try:
        assert writer.isOpened()
        for index in range(4):
            image = np.full((400, 704, 3), 120 + index * 10, np.uint8)
            image[:, 350:] = 245
            writer.write(image)
    finally:
        writer.release()
    service.model = TemporalModel().eval()
    service.checkpoint_epoch = 7
    try:
        status, data = request("/api/explain", upload=("video", "example.avi", path.read_bytes()))
    finally:
        path.unlink()
    assert status == 200, data
    assert data["predicted"] == data["explained"]
    assert data["predicted"]["class_name"] == "Cover Drive"
    assert 1 / 15 < data["predicted"]["score"] < 1
    assert data["device"] == "cpu" and data["checkpoint_epoch"] == 7
    assert data["processing_time_ms"] > 0 and data["normalization"] == "clip_wide_post_relu_min_max"
    assert data["map_status"] == "varied" and data["colormap"] == "inferno"
    assert len(data["frames"]) == 16
    for index, frame in enumerate(data["frames"]):
        assert frame["sample_index"] == index
        assert frame["source_frame_index"] == round(index * 3 / 15)
        assert frame["estimated_timestamp_s"] == frame["source_frame_index"] / 20
        assert (frame["original_width"], frame["original_height"]) == (704, 400)
        assert (frame["image_width"], frame["image_height"]) == (640, 364)
        for key in ("original_jpeg_base64", "overlay_jpeg_base64"):
            jpeg = b64decode(frame[key], validate=True)
            assert len(jpeg) <= api.EXPLAIN_MAX_IMAGE_BYTES
            assert cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR).shape == (364, 640, 3)
    assert any(f["original_jpeg_base64"] != f["overlay_jpeg_base64"] for f in data["frames"])
    service.predict.assert_not_called()
    uploads.assert_called_once()


@pytest.mark.parametrize(("filename", "contents", "expected"), [
    ("video.exe", b"x", 400), ("video.mp4", b"", 400), ("video.mp4", b"12345", 413),
    ("video.mp4", b"bad", 400),
])
def test_explain_upload_rejection(monkeypatch, service, uploads, filename, contents, expected):
    monkeypatch.setattr(api, "MAX_UPLOAD_SIZE_BYTES", 4)
    service.model = object()
    assert request("/api/explain", upload=("video", filename, contents))[0] == expected


@pytest.mark.parametrize("device", ["cuda:0", "cpu"])
def test_explain_unavailable_before_decode(monkeypatch, service, uploads, device):
    service.device = device
    service.model = object()
    service.is_loaded = device != "cpu"
    decode = Mock()
    monkeypatch.setattr(api, "preprocess_video_for_explanation", decode)
    status, data = request("/api/explain", upload=("video", "clip.mp4", b"clip"))
    assert status == 503
    assert ("SHOTSUTRA_DEVICE=cpu" if device != "cpu" else "unavailable") in data["detail"]
    decode.assert_not_called()


@pytest.mark.parametrize("limit", ["EXPLAIN_MAX_IMAGE_BYTES", "EXPLAIN_MAX_RESPONSE_BYTES"])
def test_explanation_size_limit_returns_sanitized_error(monkeypatch, service, uploads, limit):
    from backend.app.services.video import LetterboxGeometry, SampledFrame

    frames = tuple(SampledFrame(i, i, i / 20, LetterboxGeometry(32, 32)) for i in range(16))
    image = np.zeros((32, 32, 3), np.uint8)
    model = service.model = object()
    service.checkpoint_epoch = 7
    monkeypatch.setattr(api, "preprocess_video_for_explanation", lambda _: (None, frames, [image] * 16))
    render = Mock(return_value=image)
    result = SimpleNamespace(frames=frames, predicted_index=0, target_index=0,
                             predicted_score=0.6, target_score=0.6, map_status="all_zero",
                             render_overlay=render)
    constructor = Mock(return_value=SimpleNamespace(explain=Mock(return_value=result)))
    monkeypatch.setattr(api, "ExplainabilityService", constructor)
    monkeypatch.setattr(api, limit, 1)
    assert request("/api/explain", upload=("video", "clip.mp4", b"clip")) == (
        500, {"detail": "An internal error occurred while explaining the video."},
    )
    constructor.assert_called_once_with(model)
    uploads.assert_called_once()


def test_cancelled_prediction_keeps_worker_file_and_blocks_explanation(service, uploads):
    entered, release = Event(), Event()
    paths = []

    def predict(path):
        paths.append(Path(path))
        entered.set()
        assert release.wait(5)
        assert paths[0].read_bytes() == b"clip"
        raise RuntimeError("worker failure after request cancellation")

    service.predict.side_effect = predict
    upload = ("video", "clip.mp4", b"clip")

    async def check():
        task = asyncio.create_task(exchange("/api/predict", upload=upload))
        try:
            assert await asyncio.to_thread(entered.wait, 5)
            with pytest.raises(api.ExplanationBusy), api.model_execution_slot():
                pytest.fail("Prediction worker did not hold the shared model slot")
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert paths[0].exists()
            status, body = await exchange("/api/explain", upload=upload)
            assert status == 503 and "busy" in body["detail"]
            uploads.assert_called_once()
        finally:
            release.set()
        async with asyncio.timeout(5):
            while api.inference_lock.locked():
                await asyncio.sleep(0.01)
        assert not paths[0].exists()
        with api.model_execution_slot():
            pass

    asyncio.run(check())


def test_cancellation_during_upload_removes_partial_file(service, uploads):
    async def check():
        reading = asyncio.Event()
        calls = 0

        async def read(_size):
            nonlocal calls
            calls += 1
            if calls == 1:
                return b"partial data"
            reading.set()
            await asyncio.Future()

        task = asyncio.create_task(api.predict_shot(SimpleNamespace(filename="clip.mp4", read=read)))
        await asyncio.wait_for(reading.wait(), timeout=5)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert not api.inference_lock.locked()
        service.predict.assert_not_called()
        uploads.assert_called_once()

    asyncio.run(check())


def test_openapi_documents_explain_frame_limits():
    schema = api.app.openapi()
    route = schema["paths"]["/api/explain"]["post"]
    assert "multipart/form-data" in route["requestBody"]["content"]
    assert route["responses"]["200"]["content"]["application/json"]["schema"]["$ref"].endswith("/ExplainResponse")
    frames = schema["components"]["schemas"]["ExplainResponse"]["properties"]["frames"]
    assert frames["minItems"] == frames["maxItems"] == 16


@pytest.mark.parametrize(("setting", "device"), [("cpu", "cpu"), (None, "cuda")])
def test_model_startup_device_selection(monkeypatch, tmp_path, setting, device):
    fake_file = tmp_path / "stub"
    fake_file.touch()
    if setting is None:
        monkeypatch.delenv("SHOTSUTRA_DEVICE", raising=False)
    else:
        monkeypatch.setenv("SHOTSUTRA_DEVICE", setting)
    monkeypatch.setattr(inference.torch.cuda, "is_available", lambda: True)
    model = Mock()
    constructor = Mock(return_value=SimpleNamespace(to=Mock(return_value=model)))
    monkeypatch.setattr(inference, "CricketShotFineTuneModel", constructor)
    load = Mock(return_value={"model_state_dict": {}, "epoch": 7, "classes": EXPECTED_CLASSES})
    monkeypatch.setattr(inference.torch, "load", load)
    instance = inference.InferenceService(fake_file)
    instance.load_model()
    assert str(instance.device) == device
    constructor.assert_called_once()
    load.assert_called_once()
    assert load.call_args.kwargs["weights_only"] is True
    model.eval.assert_called_once()
