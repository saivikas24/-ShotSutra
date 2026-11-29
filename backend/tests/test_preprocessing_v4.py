"""Synthetic video and injected model tests for the V4 preprocessing contract."""

from types import SimpleNamespace
from unittest.mock import Mock

import cv2
import numpy as np
import pytest
import torch

from backend.app.services import preprocessing_v4 as v4
from backend.app.services import video


class Boxes:
    def __init__(self, coordinates=(), confidence=(), classes=()):
        self.xyxy = torch.tensor(coordinates, dtype=torch.float32).reshape(-1, 4)
        self.conf = torch.tensor(confidence)
        self.cls = torch.tensor(classes)

    def __len__(self):
        return len(self.conf)


def result(boxes=None, masks=None):
    return SimpleNamespace(boxes=boxes or Boxes(), masks=masks)


@pytest.fixture
def decoder(tmp_path, monkeypatch):
    path = tmp_path / "sample.avi"
    path.write_bytes(b"RIFF\x04\x00\x00\x00AVI ")
    y, x = np.mgrid[:12, :20]
    frames = [np.stack([x * 5 + index, y * 11, x + y + 40], axis=-1).astype(np.uint8)
              for index in range(5)]
    cap = SimpleNamespace(total=5, fps=25.0, width=20, height=12, seeks=[], position=0,
                          reject_seek=set(), reject_decode=set(), wrong_position=set(),
                          release=Mock(), isOpened=lambda: True)

    def get(prop):
        return {cv2.CAP_PROP_FRAME_WIDTH: cap.width, cv2.CAP_PROP_FRAME_HEIGHT: cap.height,
                cv2.CAP_PROP_FPS: cap.fps, cv2.CAP_PROP_FRAME_COUNT: cap.total,
                cv2.CAP_PROP_POS_FRAMES: cap.position}[prop]

    def set_position(prop, index):
        assert prop == cv2.CAP_PROP_POS_FRAMES
        cap.seeks.append(index)
        cap.position = index
        return index not in cap.reject_seek

    def read():
        index = cap.position
        cap.position += 2 if index in cap.wrong_position else 1
        return (False, None) if index in cap.reject_decode else (True, frames[index % len(frames)])

    cap.get, cap.set, cap.read = get, set_position, read
    monkeypatch.setattr(v4.cv2, "VideoCapture", lambda _: cap)
    return path, cap, frames


def make_model(results):
    pending = iter(results)
    calls = []

    def predict(source, **kwargs):
        calls.append((len(source), kwargs))
        return [next(pending) for _ in source]

    return SimpleNamespace(predict=predict, calls=calls)


def test_research_parity_and_metadata(decoder):
    path, cap, frames = decoder
    primary = result(Boxes([(7, 7, 8, 8), (2.4, 1.3, 12.1, 10.1)], [0.4, 0.9]))
    invalid = result(Boxes([(25, 1, 28, 5)], [0.7]))
    bat = result(Boxes([(11, -2, 19.2, 7)], [0.8]))
    masks = torch.tensor([[[0.5, 1], [0, 1]], [[0, 1], [1, 0]]], dtype=torch.float32)
    segmentation = SimpleNamespace(boxes=Boxes(classes=[0, 1]), masks=SimpleNamespace(data=masks))
    player_model = make_model([primary, result(), invalid, primary, primary])
    bat_model = make_model([bat, result(), result(), result(), result()])
    segmenter = make_model([segmentation, result(), result()])
    output = v4.V4Preprocessor(player_model, bat_model, segmenter).preprocess(path, keep_originals=True)

    assert cap.seeks == [0, 1, 2, 3, 4]
    cap.release.assert_called_once()
    common = {"device": "cpu", "half": False, "verbose": False, "conf": 0.25}
    assert player_model.calls == [(n, {**common, "classes": [0], "imgsz": 640}) for n in (2, 2, 1)]
    assert bat_model.calls == [(n, {**common, "classes": [0], "imgsz": 640, "max_det": 1}) for n in (2, 2, 1)]
    assert segmenter.calls == [(n, {**common, "imgsz": 224, "retina_masks": True}) for n in (2, 1)]

    union = cv2.resize(frames[0][0:11, 0:20], (224, 224))
    overlay = union.copy()
    overlay[:, 112:] = (255, 0, 0)
    overlay[:112, 112:] = (0, 255, 0)
    overlay[112:, :112] = (0, 255, 0)
    blended = cv2.addWeighted(union, 0.5, overlay, 0.5, 0)
    expected = [blended, *(cv2.resize(frames[i][1:11, 1:14], (224, 224)) for i in (3, 4))]
    repeated = np.linspace(0, 2, 15).round().astype(int)
    np.testing.assert_array_equal(output.bgr, np.stack([expected[i] for i in repeated]))
    np.testing.assert_array_equal(output.rgb, output.bgr[..., ::-1])
    assert output.rgb.dtype == np.uint8 and output.rgb.flags.c_contiguous
    assert np.shares_memory(output.rgb, output.bgr)
    assert output.valid_frame_count == 3 and output.rejected_crop_indices == (1, 2)
    assert output.requested_indices == tuple(cap.seeks) and not output.decode_failures
    assert output.nominal_fps == 25 and output.timestamp_basis == "zero_based_source_frame_index / nominal_fps"
    assert list(output.originals_bgr) == cap.seeks and output.originals_bgr[0] is frames[0]
    for index, sample in enumerate(output.samples):
        assert sample.sample_index == index and sample.retained_index == repeated[index]
        assert sample.frame.source_index == [0, 3, 4][repeated[index]]
        assert sample.frame.estimated_timestamp_s == sample.frame.source_index / 25
        assert (sample.frame.original_width, sample.frame.original_height) == (20, 12)
    first = output.samples[0].frame
    assert first is output.samples[1].frame
    assert first.striker.xyxy == pytest.approx((2.4, 1.3, 12.1, 10.1))
    assert first.striker.score == pytest.approx(0.9) and first.bat.score == pytest.approx(0.8)
    assert first.crop.xyxy == (0, 0, 20, 11)
    assert first.crop.scale_xy == (224 / 20, 224 / 11)
    assert first.segmentation_available
    assert output.samples[-1].frame.bat is None and not output.samples[-1].frame.segmentation_available


def test_sampling_decode_failures_and_explicit_cuda_arguments(decoder, monkeypatch):
    path, cap, _ = decoder
    cap.total = 31
    cap.reject_seek, cap.reject_decode, cap.wrong_position = {2}, {4}, {6}
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(torch.cuda, "device_count", lambda: 1)
    striker = result(Boxes([(0, 0, 10, 10)], [0.9]))
    player, bat, segmenter = make_model([striker] * 12), make_model([result()] * 12), make_model([result()] * 12)
    output = v4.V4Preprocessor(player, bat, segmenter, device="cuda:0").preprocess(path)
    expected = np.unique(np.linspace(0, 30, 15, dtype=int)).tolist()
    assert cap.seeks == expected
    assert [(f.source_index, f.reason) for f in output.decode_failures] == [
        (2, "seek_failed"), (4, "decode_failed"), (6, "unverified_position"),
    ]
    assert output.valid_frame_count == 12 and output.originals_bgr is None
    assert not {2, 4, 6}.intersection(sample.frame.source_index for sample in output.samples)
    for model in (player, bat, segmenter):
        assert len(model.calls) == 6
        assert all(size == 2 and args["device"] == 0 and args["half"] for size, args in model.calls)


@pytest.mark.parametrize(("field", "value", "message"), [
    ("fps", 0, "frame rate"), ("fps", float("nan"), "frame rate"),
    ("width", 2000, "resolution"), ("total", 0, "readable frames"),
    ("total", 4000, "duration"), ("reject_seek", set(range(5)), "verified source positions"),
])
def test_rejects_unsafe_or_unreadable_video(decoder, field, value, message):
    path, cap, _ = decoder
    setattr(cap, field, value)
    model = Mock()
    with pytest.raises(v4.VideoError, match=message):
        v4.V4Preprocessor(model, model, model).preprocess(path)
    model.predict.assert_not_called()
    cap.release.assert_called_once()


@pytest.mark.parametrize("decode", [video.extract_frames, v4._decode])
@pytest.mark.parametrize(("width", "height"), [(1280, 720), (720, 1280), (1920, 1080), (1080, 1920)])
def test_accepts_landscape_and_portrait_metadata_and_decoded_frames(decoder, decode, width, height):
    path, cap, frames = decoder
    cap.width, cap.height = width, height
    frames[:] = [np.zeros((height, width, 3), dtype=np.uint8)]
    assert decode(path)
    cap.release.assert_called_once()


@pytest.mark.parametrize("decode", [video.extract_frames, v4._decode])
@pytest.mark.parametrize("decoded", [False, True])
@pytest.mark.parametrize(("width", "height"), [(3840, 2160), (720, 1921), (1081, 1081)])
def test_rejects_oversized_metadata_or_decoded_frames(decoder, decode, decoded, width, height):
    path, cap, frames = decoder
    if decoded:
        frames[:] = [np.zeros((height, width, 3), dtype=np.uint8)]
    else:
        cap.width, cap.height = width, height
    with pytest.raises(video.VideoValidationError, match="resolution exceeds"):
        decode(path)
    assert bool(cap.seeks) is decoded
    cap.release.assert_called_once()


@pytest.mark.parametrize("decode", [video.extract_frames, v4._decode])
@pytest.mark.parametrize(("seconds", "accepted"), [(20, True), (20.0005, True), (20.002, False), (20.04, False)])
def test_duration_boundary(decoder, decode, seconds, accepted):
    path, cap, _ = decoder
    cap.total, cap.fps = 500, 500 / seconds
    if accepted:
        assert decode(path)
    else:
        with pytest.raises(video.VideoValidationError, match="duration exceeds 20 seconds"):
            decode(path)
        assert not cap.seeks
    cap.release.assert_called_once()


def test_no_striker_and_model_output_mismatch(decoder):
    path, _, _ = decoder
    segmenter = Mock()
    with pytest.raises(v4.VideoError, match="No valid striker crops"):
        v4.V4Preprocessor(make_model([result()] * 5), make_model([result()] * 5), segmenter).preprocess(path)
    segmenter.predict.assert_not_called()
    model = SimpleNamespace(predict=lambda **_: [])
    with pytest.raises(v4.VideoError, match="unexpected number"):
        v4.V4Preprocessor(model, model, model).preprocess(path)


def test_device_does_not_fall_back(monkeypatch, decoder):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    model = Mock()
    with pytest.raises(ValueError, match="unavailable"):
        v4.V4Preprocessor(model, model, model, device="cuda:0")
    with pytest.raises(ValueError, match="explicit CUDA"):
        v4.V4Preprocessor(model, model, model, device="cuda")
    model.predict.assert_not_called()
    path, _, _ = decoder
    player = make_model([result()] * 5)
    player.predictor = SimpleNamespace(device=torch.device("cpu"), model=SimpleNamespace(fp16=True))
    with pytest.raises(v4.VideoError, match="did not honor"):
        v4.V4Preprocessor(player, model, model).preprocess(path)


def test_generated_avi_uses_actual_decoder(tmp_path):
    path = tmp_path / "generated.avi"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 25, (64, 48))
    try:
        if not writer.isOpened():
            pytest.skip("OpenCV build lacks an MJPEG writer")
        for value in (20, 100, 180):
            writer.write(np.full((48, 64, 3), value, dtype=np.uint8))
    finally:
        writer.release()

    striker = result(Boxes([(0, 0, 64, 48)], [0.9]))
    preprocessor = v4.V4Preprocessor(make_model([striker] * 3), make_model([result()] * 3),
                                     make_model([result()] * 3))
    output = preprocessor.preprocess(path, keep_originals=True)
    assert output.requested_indices == (0, 1, 2) and not output.decode_failures
    assert output.valid_frame_count == 3
    for sample in output.samples:
        index = sample.frame.source_index
        assert sample.frame.estimated_timestamp_s == index / 25
        np.testing.assert_array_equal(
            output.bgr[sample.sample_index], cv2.resize(output.originals_bgr[index], (224, 224)),
        )
