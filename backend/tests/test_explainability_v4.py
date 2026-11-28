"""V4 TTA explanation tests with synthetic inputs and no checkpoint access."""

import asyncio
from base64 import b64decode
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import httpx
import cv2
import numpy as np
import pytest
from backend.tests.auth_credentials import headers as auth_headers

pytestmark = pytest.mark.usefixtures("signed_project")

import torch
from torch import nn

from backend.app import main as api
from backend.app.models.cricshot_v4 import V4B
from backend.app.services.explainability import ExplanationUnavailable
from backend.app.services.explainability_v4 import explain_v4, render_crop_overlay
from backend.app.services.inference_v4 import V4InferenceService
from backend.app.services.preprocessing_v4 import CropRecord, CropTransform, SampleRecord, TIMESTAMP_BASIS


class SpatialModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.late = nn.Sequential(nn.Identity())
        self.weight = nn.Parameter(torch.tensor(2.0))

    def forward(self, clip):
        spatial = self.late(clip[0, :, ::112, ::112, :1].permute(0, 3, 1, 2).float() / 255)
        score = spatial.mean() * self.weight
        return torch.cat([score.reshape(1, 1), score.new_zeros((1, 14))], dim=1)


def sample_input():
    rgb = np.zeros((15, 224, 224, 3), dtype=np.uint8)
    rgb[:, :, 112:, 0] = 255
    return SimpleNamespace(rgb=rgb)


def test_both_branch_gradients_and_flip_alignment():
    classifier = V4InferenceService(SpatialModel().eval(), device="cpu")
    prepared = sample_input()
    prediction, = classifier.predict(prepared.rgb)
    result = explain_v4(classifier, prepared, prediction)
    assert result.map_status == "varied"
    assert result.score_max_abs_difference == 0
    assert result.maps.shape == (15, 224, 224)
    assert result.feature_shape == (1, 2, 2)
    torch.testing.assert_close(result.original_signed, result.flipped_signed_aligned)
    torch.testing.assert_close(result.raw_maps, (result.original_signed + result.flipped_signed_aligned).relu())
    assert result.gradient_max_abs[0] == pytest.approx(result.gradient_max_abs[1])
    probability = prediction.predicted.score
    assert result.gradient_max_abs[0] == pytest.approx(probability * (1 - probability) / 60)
    assert result.maps[:, :, 0].max() == 0 and result.maps[:, :, -1].min() == 1
    assert classifier.model.weight.grad is None
    assert not classifier.model.late[-1]._forward_hooks


def test_actual_v4_architecture_cpu_with_random_weights():
    with torch.random.fork_rng():
        torch.manual_seed(37)
        classifier = V4InferenceService(V4B().eval(), device="cpu")
        rgb = np.random.default_rng(37).integers(0, 256, size=(15, 224, 224, 3), dtype=np.uint8)
    prediction, = classifier.predict(rgb)
    result = explain_v4(classifier, SimpleNamespace(rgb=rgb), prediction)
    assert result.score_max_abs_difference <= 1e-5
    assert all(gradient > 0 and np.isfinite(gradient) for gradient in result.gradient_max_abs)
    assert result.map_status == "varied"
    assert result.feature_shape == (1280, 7, 7)
    assert torch.isfinite(result.maps).all()
    assert torch.count_nonzero(torch.std(result.maps, dim=(1, 2)))
    assert all(parameter.grad is None for parameter in classifier.model.parameters())


def test_reports_parity_failure_without_leaking_hook():
    classifier = V4InferenceService(SpatialModel().eval(), device="cpu")
    prepared = sample_input()
    prediction, = classifier.predict(prepared.rgb)
    with pytest.raises(ExplanationUnavailable, match="parity"):
        explain_v4(classifier, prepared, replace(prediction, original_probabilities=(0.0,) * 15))
    assert not classifier.model.late[-1]._forward_hooks


def test_zero_positive_maps_are_not_amplified():
    classifier = V4InferenceService(SpatialModel().eval(), device="cpu")
    prepared = sample_input()
    prepared.rgb[:] = 0
    prediction, = classifier.predict(prepared.rgb)
    result = explain_v4(classifier, prepared, prediction)
    assert result.map_status == "all_zero"
    assert all(value > 0 for value in result.gradient_max_abs)
    assert torch.count_nonzero(result.raw_maps) == torch.count_nonzero(result.maps) == 0


def test_crop_overlay_changes_only_crop_and_skips_constant_maps():
    original = np.full((24, 48, 3), 100, dtype=np.uint8)
    frame = CropRecord(0, 0, 48, 24, None, None, CropTransform((10, 4, 40, 20)), False)
    heatmap = torch.linspace(0, 1, 224).repeat(224, 1)
    overlay = render_crop_overlay(original, frame, heatmap)
    changed = np.any(original != overlay, axis=-1)
    assert changed[4:20, 10:40].any()
    changed[4:20, 10:40] = False
    assert not changed.any()
    np.testing.assert_array_equal(render_crop_overlay(original, frame, torch.ones_like(heatmap)), original)
    with pytest.raises(ExplanationUnavailable, match="Non-finite"):
        render_crop_overlay(original, frame, torch.full_like(heatmap, torch.nan))


def test_api_preserves_repeated_samples_and_upload_cleanup(monkeypatch):
    prepared = sample_input()
    original = np.full((24, 48, 3), 100, dtype=np.uint8)
    frame = CropRecord(3, 0.1, 48, 24, None, None, CropTransform((10, 4, 40, 20)), False)
    prepared.originals_bgr = {3: original}
    prepared.nominal_fps, prepared.timestamp_basis = 30.0, TIMESTAMP_BASIS
    prepared.samples = [SampleRecord(index, 0, frame) for index in range(15)]
    classifier = V4InferenceService(SpatialModel().eval(), device="cpu")
    paths = []

    def explain(path):
        paths.append(Path(path))
        assert paths[-1].read_bytes() == b"clip"
        prediction, = classifier.predict(prepared.rgb)
        return prediction, prepared, explain_v4(classifier, prepared, prediction)

    pipeline = SimpleNamespace(device="cpu", grad_cam_available=True, explain=explain)
    monkeypatch.setattr(api, "active_model_version", "v4")
    monkeypatch.setattr(api, "v4_pipeline", pipeline)
    monkeypatch.setattr(api, "inference_lock", asyncio.Lock())

    async def verify():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), base_url="http://test", headers=auth_headers()) as client:
            assert (await client.get("/api/v4/health")).json()["grad_cam_available"] is True
            response = await client.post("/api/v4/explain", files={"video": ("clip.avi", b"clip")})
            assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
            data = response.json()
            assert data["predicted"] == data["explained"]
            assert [frame["sample_index"] for frame in data["frames"]] == list(range(15))
            assert all(frame["retained_index"] == 0 and frame["source_frame_index"] == 3 for frame in data["frames"])
            assert data["frames"][0]["original_jpeg_base64"] != data["frames"][0]["overlay_jpeg_base64"]
            assert data["feature_shape"] == [1, 2, 2]
            member = data["frames"][0]
            assert member["attribution"]["clip_relative_peak"] == 1
            assert member["attribution"]["positive_cell_fraction"] == 0.5
            assert member["attribution"]["original_signed_mean"] == pytest.approx(member["attribution"]["flipped_signed_mean"])
            crop = member["crop_preview"]
            assert (crop["width"], crop["height"]) == (30, 16)
            def decode(value):
                return cv2.imdecode(np.frombuffer(b64decode(value), dtype=np.uint8), cv2.IMREAD_COLOR)
            source_crop = decode(crop["original_jpeg_base64"])
            blended_crop = decode(crop["overlay_jpeg_base64"])
            np.testing.assert_array_equal(source_crop, original[4:20, 10:40])
            assert blended_crop.shape == source_crop.shape and np.any(blended_crop != source_crop)
            monkeypatch.setattr(api, "EXPLAIN_MAX_RESPONSE_BYTES", len(response.content) - 400)
            capped = await client.post("/api/v4/explain", files={"video": ("clip.avi", b"clip")})
            assert capped.status_code == 200 and all(f["crop_preview"] is None for f in capped.json()["frames"])
            monkeypatch.setattr(api, "EXPLAIN_MAX_RESPONSE_BYTES", 100)
            assert (await client.post("/api/v4/explain", files={"video": ("clip.avi", b"clip")})).status_code == 413
            pipeline.grad_cam_available = False
            assert (await client.get("/api/v4/health")).json()["grad_cam_available"] is False
            assert (await client.post("/api/v4/explain", files={"video": ("clip.avi", b"clip")})).status_code == 503

    asyncio.run(verify())
    assert len(paths) == 3 and all(not path.exists() for path in paths)
