"""Test the V4 Studio HTTP contract with synthetic frames and injected detectors."""

import asyncio
from base64 import b64decode
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

import cv2
import httpx
import numpy as np
import pytest
from backend.tests.auth_credentials import headers as auth_headers

pytestmark = pytest.mark.usefixtures("signed_project")

import torch

from backend.app import main as api
from backend.app.models.cricshot_v4 import CLASSES
from backend.app.services import detection_studio as studio, preprocessing_v4 as v4
from backend.tests.test_preprocessing_v4 import Boxes, make_model, result


def decode(image):
    return cv2.imdecode(np.frombuffer(b64decode(image["jpeg_base64"]), dtype=np.uint8), cv2.IMREAD_COLOR)


@pytest.fixture
def runtime(monkeypatch):
    originals = {
        0: np.full((100, 180, 3), (55, 65, 75), dtype=np.uint8),
        3: np.full((100, 180, 3), (20, 40, 100), dtype=np.uint8),
        6: np.full((100, 180, 3), (90, 80, 70), dtype=np.uint8),
    }
    calls = []
    striker = result(Boxes([(20, 25, 100, 80)], [0.9]))
    bat = result(Boxes([(100, 30, 150, 60)], [0.8]))
    mask = SimpleNamespace(boxes=Boxes(classes=[0, 1]), masks=SimpleNamespace(data=torch.tensor([
        [[1., 0.], [1., 0.]], [[0., 1.], [0., 1.]],
    ])))
    monkeypatch.setattr(v4, "_decode", lambda _: (originals, 30, (0, 3, 6), ()))

    def predict(path, *, keep_originals=False):
        calls.append((Path(path), keep_originals))
        assert Path(path).read_bytes() == b"clip"
        models = (make_model([striker, result(), striker]), make_model([bat, result(), result()]),
                  make_model([mask, result()]))
        prepared = v4.V4Preprocessor(*models).preprocess(path, keep_originals=keep_originals)
        assert [sum(batch_size for batch_size, _ in model.calls) for model in models] == [3, 3, 2]
        probabilities = [(i + 1) / 120 for i in range(15)]
        ranked = [SimpleNamespace(class_index=i, class_name=CLASSES[i], score=probabilities[i]) for i in range(14, 9, -1)]
        prediction = SimpleNamespace(predicted=ranked[0], top5=ranked, probabilities=probabilities,
                                     checkpoint_epoch=20, device="cpu", precision="cpu_fp32")
        return SimpleNamespace(prediction=prediction, preprocessed=prepared, total_processing_ms=100,
                               preprocessing_ms=90, classification_ms=10)

    monkeypatch.setattr(api, "active_model_version", "v4")
    monkeypatch.setattr(api, "v4_pipeline", SimpleNamespace(predict=predict))
    monkeypatch.setattr(api, "inference_lock", asyncio.Lock())
    return calls


async def request(query):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), base_url="http://test", headers=auth_headers()) as client:
        return await client.post("/api/v4/predict" + query, files={"video": ("clip.avi", b"clip")})


def test_studio_is_opt_in_and_uses_same_prediction(runtime):
    async def verify():
        plain = await request("")
        extra = await request("?include_detection_studio=true")
        assert plain.status_code == extra.status_code == 200
        assert extra.headers["cache-control"] == "no-store"
        assert len(extra.content) <= api.STUDIO_MAX_RESPONSE_BYTES
        body = extra.json()
        data = body.pop("detection_studio")
        assert body.pop("detection_studio_error") is None
        assert body == plain.json()
        assert len(data["samples"]) == 15
        assert [sample["sample_index"] for sample in data["samples"]] == list(range(15))
        assert [sample["retained_index"] for sample in data["samples"]] == [0] * 8 + [1] * 7
        first, last = data["frames"]
        assert first["source_frame_index"] == 0 and last["source_frame_index"] == 6
        assert last["estimated_timestamp_s"] == pytest.approx(0.2)
        assert first["striker"]["xyxy"] == [20, 25, 100, 80]
        assert first["striker"]["score"] == pytest.approx(.9)
        assert first["bat"]["xyxy"] == [100, 30, 150, 60]
        assert first["crop_xyxy"] == [7, 25, 163, 80]
        assert first["crop_output_size"] == [224, 224]
        assert decode(first["original"]).shape == (100, 180, 3)
        assert decode(first["crop"]).shape == (224, 224, 3)
        np.testing.assert_allclose(decode(first["crop"])[100, 75], [55, 65, 75], atol=4)
        segmented = decode(first["segmentation"])
        np.testing.assert_allclose(segmented[100, 50], [155, 32, 38], atol=5)
        np.testing.assert_allclose(segmented[100, 175], [28, 160, 38], atol=5)
        assert last["bat"] is None and last["segmentation"] is None and not last["segmentation_available"]

    asyncio.run(verify())
    assert [flag for _, flag in runtime] == [False, True]
    assert all(not path.exists() for path, _ in runtime)


def test_encoded_image_bounds_and_unavailable_image(monkeypatch):
    image = np.zeros((1080, 1920, 3), dtype=np.uint8)
    output = studio._encode(image)
    assert (output.width, output.height) == (640, 360)
    assert len(b64decode(output.jpeg_base64)) <= studio.STUDIO_MAX_IMAGE_BYTES
    assert decode(output.model_dump()).shape == (360, 640, 3)
    too_large = Mock(return_value=(True, np.empty(studio.STUDIO_MAX_IMAGE_BYTES + 1, dtype=np.uint8)))
    monkeypatch.setattr(studio.cv2, "imencode", too_large)
    assert studio._encode(image) is None and too_large.call_count == 3


@pytest.mark.parametrize("failure", ["limit", "encoding"])
def test_studio_failure_keeps_prediction_and_cleans_upload(runtime, monkeypatch, failure):
    if failure == "limit":
        monkeypatch.setattr(api, "STUDIO_MAX_RESPONSE_BYTES", 4096)
    else:
        monkeypatch.setattr(api, "encode_detection_studio", Mock(side_effect=ValueError("private/path")))
    response = asyncio.run(request("?include_detection_studio=true"))
    body = response.json()
    assert response.status_code == 200 and body["top_class"] == CLASSES[-1]
    assert body["detection_studio"] is None and body["detection_studio_error"]
    assert "private/path" not in response.text and not runtime[0][0].exists()
    assert len(response.content) <= 4096


def test_cancelled_studio_keeps_slot_and_upload_until_encoding_finishes(runtime, monkeypatch):
    entered, release = Event(), Event()
    original_encoder = api.encode_detection_studio

    def encode(prepared):
        entered.set()
        assert release.wait(5)
        assert runtime[0][0].exists()
        return original_encoder(prepared)

    monkeypatch.setattr(api, "encode_detection_studio", encode)

    async def verify():
        task = asyncio.create_task(request("?include_detection_studio=true"))
        try:
            assert await asyncio.to_thread(entered.wait, 5)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert runtime[0][0].exists()
            assert (await request("")).status_code == 503
        finally:
            release.set()
            await asyncio.wait_for(api.inference_lock.acquire(), 5)
            api.inference_lock.release()
        assert len(runtime) == 1 and not runtime[0][0].exists()

    asyncio.run(verify())
