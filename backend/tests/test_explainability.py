"""CPU-only numerical and lifecycle tests; all inputs and weights are synthetic."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Event
from weakref import ref
import gc

import cv2
import numpy as np
import pytest
import torch
from torch import nn

from backend.app.services import video
from backend.app.services.explainability import (
    ClipExplanation, ExplainabilityService, ExplanationBusy, ExplanationUnavailable, model_execution_slot,
)
from src.model_finetune import CricketShotFineTuneModel


class KnownLogits(nn.Module):
    """Linear clip logits with different known derivatives for each sample."""

    def __init__(self):
        super().__init__()
        self.cnn = nn.Sequential(nn.AvgPool2d(32))
        self.scale = nn.Parameter(torch.tensor(1.0))

    def forward(self, clip):
        features = self.cnn(clip[0])[:, 0]
        time_weight = torch.arange(1, 17, dtype=features.dtype)
        score = (features.mean((-2, -1)) * time_weight).sum() * self.scale
        return torch.stack([score, -score] + [score * 0] * 13)[None]


@pytest.fixture
def sample():
    clip = torch.linspace(0, 0.02, 224).expand(1, 16, 3, 224, 224)
    frames = tuple(video.SampledFrame(i, i, i / 30, video.LetterboxGeometry(896, 540))
                   for i in range(16))
    return clip, frames


def test_known_derivatives_clip_scale_and_native_alignment(sample):
    clip, frames = sample
    model = KnownLogits().eval()
    model.scale.grad = torch.tensor(42.0)
    with torch.inference_mode():
        inputs = clip.clone()
        expected_scores = model(inputs).softmax(dim=1)[0]
        result = ExplainabilityService(model).explain(inputs, frames)
    assert result.predicted_index == result.target_index == 0
    assert result.target_score == result.predicted_score == expected_scores[0].item()
    assert result.frames == frames
    assert not result.raw_maps.requires_grad and not result.normalized_maps.requires_grad
    assert result.map_status == "varied" and result.normalized_maps.shape == (16, 224, 224)
    expected = model.cnn(clip[0])[:, 0] * torch.arange(1, 17)[:, None, None] / 49
    torch.testing.assert_close(result.raw_maps, expected)
    for i in (0, 15):
        resized = cv2.resize(expected[i].numpy(), (224, 224))
        normalized = (resized - expected.min().item()) / (expected.max() - expected.min()).item()
        np.testing.assert_allclose(result.normalized_maps[i], normalized, atol=3e-7)
        original_map = cv2.resize(normalized[44:179, :], (896, 540))
        np.testing.assert_allclose(result.original_size_map(i), original_map, atol=4e-7)
    assert model.scale.grad.item() == 42 and model.scale.requires_grad and model.scale.item() == 1
    assert not model.training and not model.cnn[-1]._forward_hooks
    with pytest.raises(ValueError):
        result.original_size_map(-1)


@pytest.mark.parametrize("target", [1, 2])
def test_other_target_reverses_or_zeroes_attribution(sample, target):
    result = ExplainabilityService(KnownLogits().eval()).explain(*sample, target_index=target)
    assert result.predicted_index == 0 and result.target_index == target
    assert result.target_score < result.predicted_score
    assert result.map_status == "all_zero" and not result.normalized_maps.any()


def test_constant_positive_clip_is_reported(sample):
    class ConstantMap(KnownLogits):
        def forward(self, clip):
            score = self.cnn(clip[0])[:, 0].sum()
            return score.expand(1, 15)

    clip, frames = sample
    result = ExplainabilityService(ConstantMap().eval()).explain(torch.ones_like(clip), frames)
    assert result.map_status == "constant"
    assert (result.raw_maps == 1).all() and not result.normalized_maps.any()


def test_real_v3_architecture_eval_cpu_with_random_weights(sample):
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(11)
        model = CricketShotFineTuneModel().eval()
        clip = torch.randn_like(sample[0])
    with torch.inference_mode():
        logits = model(clip)
    result = ExplainabilityService(model).explain(clip, sample[1])
    assert result.predicted_index == logits.argmax().item()
    assert result.predicted_score == pytest.approx(logits.softmax(1).max().item(), abs=1e-6)
    assert result.raw_maps.shape == (16, 7, 7)
    assert result.map_status == "varied"
    assert all(p.grad is None for p in model.parameters())
    assert all(not m.training for m in model.modules())


@pytest.mark.parametrize("target", [-1, 15, True, 0.5])
def test_invalid_target(sample, target):
    with pytest.raises(ValueError, match="target"):
        ExplainabilityService(KnownLogits().eval()).explain(*sample, target_index=target)


def test_invalid_configuration_and_inputs(sample):
    clip, frames = sample
    service = ExplainabilityService(KnownLogits())
    with pytest.raises(ExplanationUnavailable, match="evaluation"):
        service.explain(clip, frames)
    service.model.eval()
    for bad_clip in (clip.double(), clip[:, :15], clip * float("nan")):
        with pytest.raises(ValueError):
            service.explain(bad_clip, frames)
    for bad_frames in (frames[:-1], frames[::-1], frames[:2] + (replace(frames[2], source_index=0),) + frames[3:],
                       (replace(frames[0], estimated_timestamp_s=float("nan")),) + frames[1:]):
        with pytest.raises(ValueError):
            service.explain(clip, bad_frames)
    service.model.to("meta")  # Exercise device rejection without allocating on a GPU.
    with pytest.raises(ExplanationUnavailable, match="CPU"):
        service.explain(clip, frames)


@pytest.mark.parametrize("failure", ["forward", "nonfinite", "gradient", "disconnected"])
def test_exception_releases_hook_and_slot(sample, failure):
    class Broken(KnownLogits):
        def forward(self, clip):
            scores = super().forward(clip)
            if failure == "forward":
                raise RuntimeError("forward failed")
            if failure == "nonfinite":
                return scores * float("nan")
            if failure == "gradient":
                # Finite forward, undefined derivative at zero.
                return (scores - scores.detach()).sqrt()
            return scores.detach() + self.scale

    model = Broken().eval()
    with pytest.raises(RuntimeError, match="forward failed|Non-finite|disconnected"):
        ExplainabilityService(model).explain(*sample)
    assert not model.cnn[-1]._forward_hooks and model.scale.grad is None
    with model_execution_slot():
        pass


def test_exclusive_execution_across_callers(sample):
    entered, release = Event(), Event()

    class BlockingModel(KnownLogits):
        def forward(self, clip):
            entered.set()
            assert release.wait(timeout=10)
            return super().forward(clip)

    model = BlockingModel().eval()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(ExplainabilityService(model).explain, *sample)
        try:
            assert entered.wait(timeout=10)
            with pytest.raises(ExplanationBusy):
                ExplainabilityService(model).explain(*sample)
            with pytest.raises(ExplanationBusy), model_execution_slot():
                pytest.fail("ordinary prediction entered an occupied slot")
        finally:
            release.set()
        assert future.result(timeout=10).map_status == "varied"
    assert not model.cnn[-1]._forward_hooks


@pytest.mark.parametrize("wh", [(32, 19), (19, 32)])
def test_metadata_decode_matches_old_path(monkeypatch, tmp_path, wh):
    width, height = wh
    path = tmp_path / "synthetic.avi"
    path.write_bytes(b"RIFF\x04\x00\x00\x00AVI ")
    indices = []
    positions_verified = True

    class Capture:
        def __init__(self, _):
            self.position = 0

        def isOpened(self):
            return True

        def get(self, prop):
            return {cv2.CAP_PROP_FRAME_WIDTH: width, cv2.CAP_PROP_FRAME_HEIGHT: height,
                    cv2.CAP_PROP_FPS: 25, cv2.CAP_PROP_FRAME_COUNT: 4,
                    cv2.CAP_PROP_POS_FRAMES: self.position if positions_verified else 0}[prop]

        def set(self, prop, position):
            self.position = position
            return True

        def read(self):
            indices.append(self.position)
            value = (self.position, 50, 200)
            self.position += 1
            return True, np.full((height, width, 3), value, dtype=np.uint8)

        def release(self):
            pass

    monkeypatch.setattr(video.cv2, "VideoCapture", Capture)
    old = video.preprocess_video(str(path))
    clip, frames = video.preprocess_video_with_metadata(str(path))
    torch.testing.assert_close(old, clip, atol=0, rtol=0)
    expected = [round(i * 3 / 15) for i in range(16)]
    assert indices == expected * 2
    assert [f.source_index for f in frames] == expected
    assert [f.sample_index for f in frames] == list(range(16))
    assert [f.estimated_timestamp_s for f in frames] == [i / 25 for i in expected]
    assert all(f.geometry == video.LetterboxGeometry(width, height) for f in frames)
    assert frames[0].geometry.padding_ltrb == ((0, 45, 0, 46) if width > height else (45, 0, 46, 0))
    # Verify retained production channel order, normalization and black padding.
    mean, std = torch.tensor(video.NORMALIZE.mean), torch.tensor(video.NORMALIZE.std)
    torch.testing.assert_close(clip[0, -1, :, 110, 110], (torch.tensor([200, 50, 3]) / 255 - mean) / std)
    torch.testing.assert_close(clip[0, -1, :, 0, 0], -mean / std)
    positions_verified = False
    with pytest.raises(video.VideoError, match="position"):
        video.preprocess_video_with_metadata(str(path))


def test_real_decoder_on_generated_short_clip(tmp_path):
    path = str(tmp_path / "generated.avi")
    writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), 20, (64, 40))
    try:
        if not writer.isOpened():
            pytest.skip("Local OpenCV build lacks an MJPEG writer")
        for i in range(6):
            writer.write(np.full((40, 64, 3), (20 * i, 30, 200), dtype=np.uint8))
    finally:
        writer.release()
    tensor, frames = video.preprocess_video_with_metadata(path)
    assert torch.equal(tensor, video.preprocess_video(path))
    for i, frame in enumerate(frames):
        source = round(i * 5 / 15)
        assert frame == video.SampledFrame(i, source, source / 20, video.LetterboxGeometry(64, 40))


@pytest.fixture
def overlay_data():
    # 32 x 19 scales to 224 x 133 with asymmetric vertical padding (45, 46).
    frames = tuple(video.SampledFrame(i, i, i / 25, video.LetterboxGeometry(32, 19))
                   for i in range(16))
    raw = torch.zeros(16, 7, 7)
    raw[:, 3:, 2:] = 1
    maps = torch.linspace(0, 1, 224)[:, None].expand(16, 224, 224).clone()
    maps[1] *= 0.5
    result = ClipExplanation(0, 0.5, 0, 0.5, frames, raw, maps, "varied")
    return result, np.full((19, 32, 3), (23, 127, 211), np.uint8)


def test_overlay_pixel_alignment_shared_colour_scale_and_opacity(overlay_data):
    result, frame = overlay_data
    original = frame.copy()
    for sample, opacity in [(0, 1), (1, 0.65)]:
        aligned = cv2.resize(result.normalized_maps[sample, 45:178].numpy(), (32, 19))
        inferno = cv2.applyColorMap(np.rint(aligned * 255).astype(np.uint8), cv2.COLORMAP_INFERNO)
        alpha = aligned[:, :, None] * opacity
        expected = np.rint(original * (1 - alpha) + inferno * alpha)
        output = result.render_overlay(sample, frame, opacity)
        np.testing.assert_allclose(output, expected, atol=1, rtol=0)
        assert output.dtype == np.uint8 and output.nbytes == frame.nbytes
        assert not np.shares_memory(output, frame)
    np.testing.assert_array_equal(original, frame)


def test_overlay_leaves_flat_and_transparent_frames_unchanged(overlay_data):
    result, frame = overlay_data
    np.testing.assert_array_equal(result.render_overlay(0, frame, 0), frame)
    # A constant individual frame can have a positive intensity on the shared clip scale.
    for level in (0.0, 0.6):
        result.raw_maps[1].fill_(level)
        result.normalized_maps[1].fill_(level)
        output = result.render_overlay(1, frame)
        np.testing.assert_array_equal(output, frame)
        assert not np.shares_memory(output, frame)
    result.normalized_maps[0, 45:178] = 0
    np.testing.assert_array_equal(result.render_overlay(0, frame), frame)


def test_overlay_rejects_invalid_arguments_and_map(overlay_data):
    result, frame = overlay_data
    for opacity in (-0.1, 1.01, float("nan"), float("inf"), True, "0.5"):
        with pytest.raises(ValueError, match="Opacity"):
            result.render_overlay(0, frame, opacity)
    for invalid in (frame.astype(np.float32), frame[:, :, 0], frame[:-1]):
        with pytest.raises(ValueError, match="BGR"):
            result.render_overlay(0, invalid)
    with pytest.raises(ValueError, match="index"):
        result.render_overlay(16, frame)
    for value, message in [(1.25, "normalized"), (float("nan"), "Non-finite")]:
        result.normalized_maps[0, 45, 0] = value
        with pytest.raises(ExplanationUnavailable, match=message):
            result.render_overlay(0, frame)


def test_renderer_failure_releases_scratch_and_allows_retry(overlay_data, monkeypatch):
    result, frame = overlay_data
    buffers = []

    def fail(intensity, _palette):
        buffers.append(ref(intensity))
        raise cv2.error("synthetic colour mapping failure")

    with monkeypatch.context() as patch:
        patch.setattr(cv2, "applyColorMap", fail)
        with pytest.raises(ExplanationUnavailable, match="render"):
            result.render_overlay(0, frame)
    gc.collect()
    assert buffers[0]() is None
    assert result.render_overlay(0, frame).shape == frame.shape


def test_missing_activation_removes_hook_and_allows_retry(sample):
    class SkipsLayer(KnownLogits):
        skip = True

        def forward(self, clip):
            if self.skip:
                return self.scale.expand(1, 15)
            return super().forward(clip)

    model = SkipsLayer().eval()
    service = ExplainabilityService(model)
    with pytest.raises(ExplanationUnavailable, match="Missing spatial activation"):
        service.explain(*sample)
    assert not model.cnn[-1]._forward_hooks and model.scale.grad is None
    model.skip = False
    assert service.explain(*sample).map_status == "varied"


def test_malformed_metadata_and_geometry_fail_before_forward(sample):
    clip, frames = sample
    service = ExplainabilityService(KnownLogits().eval())
    first = frames[0]
    for record in (None, replace(first, sample_index=False), replace(first, estimated_timestamp_s="0"),
                   replace(first, geometry=None), replace(first, geometry=video.LetterboxGeometry(0, 40)),
                   replace(first, geometry=video.LetterboxGeometry(1920, 1)),
                   replace(first, geometry=video.LetterboxGeometry(video.MAX_VIDEO_LONG_SIDE + 1, 40))):
        with pytest.raises(ValueError):
            service.explain(clip, (record, *frames[1:]))
