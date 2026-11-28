"""TTA contract checks with a small deterministic classifier double."""

import math

import numpy as np
import pytest
import torch
from torch import nn

from backend.app.models.cricshot_v4 import CLASSES
from backend.app.services.inference_v4 import V4InferenceService


class BranchClassifier(nn.Module):
    def __init__(self):
        super().__init__()
        self.register_buffer("anchor", torch.zeros(()))
        self.calls = []

    def forward(self, frames):
        assert not torch.is_grad_enabled()
        assert not self.training
        assert not torch.is_autocast_enabled("cpu")
        self.calls.append(frames.clone())
        left = frames[:, 0, 0, 0, 0].float()
        right = frames[:, 0, 0, -1, 0].float()
        return torch.stack([left, right * 0.5, *[left * 0 - 3] * 13], dim=1).half()


@pytest.fixture
def frames():
    batch = torch.arange(2 * 15 * 224 * 224 * 3, dtype=torch.int32).to(torch.uint8)
    batch = batch.reshape(2, 15, 224, 224, 3)
    batch[:, 0, 0, 0, 0] = torch.tensor([6, 1], dtype=torch.uint8)
    batch[:, 0, 0, -1, 0] = torch.tensor([1, 6], dtype=torch.uint8)
    return batch


def probabilities(logits):
    weights = [math.exp(value) for value in logits]
    return [weight / sum(weights) for weight in weights]


def test_locked_probability_tta_and_width_only_flip(frames):
    model = BranchClassifier().eval()
    service = V4InferenceService(model, device="cpu")
    copy = frames.clone()
    with torch.autocast("cpu", dtype=torch.bfloat16):
        predictions = service.predict(frames)
    assert len(model.calls) == 2 and len(predictions) == 2
    assert torch.equal(model.calls[0], copy) and torch.equal(frames, copy)
    # Independent axis reversal preserves every time, row and channel position.
    np.testing.assert_array_equal(model.calls[1].numpy(), copy.numpy()[:, :, :, ::-1, :])
    for pred, (left, right) in zip(predictions, [(6, 1), (1, 6)]):
        original = probabilities([left, right * 0.5] + [-3] * 13)
        flipped = probabilities([right, left * 0.5] + [-3] * 13)
        average = [(a + b) / 2 for a, b in zip(original, flipped)]
        # Python's reference uses double precision; the service intentionally uses FP32.
        assert pred.original_probabilities == pytest.approx(original, abs=5e-7)
        assert pred.flipped_probabilities == pytest.approx(flipped, abs=5e-7)
        assert pred.probabilities == pytest.approx(average, abs=5e-7)
        assert not np.allclose(pred.probabilities, probabilities([(left + right) / 2, (left + right) / 4] + [-3] * 13))
        assert pred.predicted == pred.top5[0]
        indices = sorted(range(15), key=lambda idx: -average[idx])[:5]
        assert [entry.class_index for entry in pred.top5] == indices
        assert [entry.class_name for entry in pred.top5] == [CLASSES[idx] for idx in indices]
        assert [entry.score for entry in pred.top5] == pytest.approx([average[idx] for idx in indices], abs=5e-7)
        assert (pred.device, pred.precision, pred.model_version, pred.checkpoint_epoch) == ("cpu", "cpu_fp32", "v4", 20)
        assert pred.processing_time_ms >= 0


def test_repeatable_results_for_preprocessor_array(frames):
    service = V4InferenceService(BranchClassifier().eval(), device="cpu")
    array = frames[0].numpy()
    one, = service.predict(array)
    two, = service.predict(array)
    assert (one.probabilities, one.original_probabilities, one.flipped_probabilities, one.top5) == (
        two.probabilities, two.original_probabilities, two.flipped_probabilities, two.top5,
    )


@pytest.mark.parametrize(("shape", "dtype", "device", "error", "message"), [
    ((0, 15, 224, 224, 3), torch.uint8, "cpu", ValueError, "shaped"),
    ((1, 16, 224, 224, 3), torch.uint8, "cpu", ValueError, "shaped"),
    ((15, 224, 224, 3), torch.float32, "cpu", TypeError, "uint8"),
    ((15, 224, 224, 3), torch.uint8, "meta", ValueError, "configured inference device"),
])
def test_invalid_inputs_fail_before_forward(shape, dtype, device, error, message):
    model = BranchClassifier().eval()
    service = V4InferenceService(model, device="cpu")
    with pytest.raises(error, match=message):
        service.predict(torch.empty(shape, dtype=dtype, device=device))
    assert not model.calls


def test_model_metadata_and_device_validation(monkeypatch, frames):
    model = BranchClassifier().eval()
    with pytest.raises(ValueError, match="class order"):
        V4InferenceService(model, device="cpu", classes=tuple(reversed(CLASSES)))
    with pytest.raises(ValueError, match="epoch 20"):
        V4InferenceService(model, device="cpu", epoch=19)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(ValueError, match="unavailable"):
        V4InferenceService(model, device="cuda:0")
    with pytest.raises(ValueError, match="explicit CUDA"):
        V4InferenceService(model, device="cuda")
    with pytest.raises(ValueError, match="on cpu"):
        V4InferenceService(BranchClassifier().eval().to("meta"), device="cpu")
    service = V4InferenceService(model, device="cpu")
    model.train()
    with pytest.raises(ValueError, match="evaluation mode"):
        service.predict(frames)


@pytest.mark.parametrize(("value", "message"), [
    (torch.full((2, 15), float("nan")), "non-finite"),
    (torch.full((2, 15), float("inf")), "non-finite"),
    (torch.zeros(2, 14), "shape"),
    (torch.zeros(2, 15, dtype=torch.int32), "floating point"),
])
def test_invalid_logits_in_flipped_branch_fail_entire_prediction(frames, value, message):
    class InvalidFlip(BranchClassifier):
        def forward(self, frames):
            valid = super().forward(frames)
            return value if len(self.calls) == 2 else valid

    with pytest.raises(ValueError, match=f"Flipped.*{message}"):
        V4InferenceService(InvalidFlip().eval(), device="cpu").predict(frames)
