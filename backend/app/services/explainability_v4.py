"""Clip-level Grad-CAM for the mean of the original and flipped V4 scores."""

from dataclasses import dataclass
from time import perf_counter

import cv2
import numpy as np
import torch
from torch import Tensor
from torch.nn import functional as F

from ..models.cricshot_v4 import CLASSES, FRAME_COUNT, IMAGE_SIZE
from .explainability import ExplanationUnavailable, _require_finite
from .inference_v4 import V4InferenceService, V4Prediction
from .preprocessing_v4 import CropRecord, V4PreprocessingResult


SCORE_PARITY_ATOL = 1e-5
OPACITY = 0.65


@dataclass(frozen=True)
class V4Attribution:
    maps: Tensor
    map_status: str
    gradient_max_abs: tuple[float, float]
    score_max_abs_difference: float
    attribution_ms: float
    raw_maps: Tensor  # Native post-ReLU maps before clip normalization.
    original_signed: Tensor
    flipped_signed_aligned: Tensor
    feature_shape: tuple[int, int, int]  # Channels, height, width per sample.


def _branch(model, sequence: Tensor, target: int) -> tuple[Tensor, Tensor, float, tuple[int, int, int]]:
    activation = None

    def capture(_module, _inputs, output):
        nonlocal activation
        if activation is not None or not isinstance(output, Tensor) or output.ndim != 4 or output.shape[0] != FRAME_COUNT:
            raise ExplanationUnavailable("Unexpected V4 spatial activation.")
        activation = output.detach().requires_grad_(True)
        return activation

    with model.late[-1].register_forward_hook(capture), torch.enable_grad():
        logits = model(sequence)
        if activation is None or logits.shape != (1, len(CLASSES)) or not logits.requires_grad:
            raise ExplanationUnavailable("V4 logits are disconnected from the spatial layer.")
        _require_finite(logits, "V4 logits")
        _require_finite(activation, "V4 spatial activations")
        scores = logits.float().softmax(dim=-1)[0]
        # Each branch contributes exactly half of the final TTA probability.
        gradient, = torch.autograd.grad(scores[target] * 0.5, activation, allow_unused=True)
    if gradient is None:
        raise ExplanationUnavailable("V4 target score is disconnected from the spatial layer.")
    _require_finite(gradient, "V4 branch gradients")
    maximum = gradient.abs().max().item()
    if maximum == 0:
        raise ExplanationUnavailable("A V4 branch has zero gradient for the target score.")
    signed = (gradient.mean(dim=(-2, -1), keepdim=True) * activation.detach()).sum(dim=1)
    _require_finite(signed, "V4 signed contribution")
    return scores.detach(), signed, maximum, tuple(activation.shape[1:])


def explain_v4(classifier: V4InferenceService, prepared: V4PreprocessingResult,
               prediction: V4Prediction) -> V4Attribution:
    if classifier.device.type != "cpu" or prediction.precision != "cpu_fp32":
        raise ExplanationUnavailable("V4 AI Vision currently requires CPU FP32.")
    started = perf_counter()
    target = prediction.predicted.class_index
    with torch.inference_mode(False), torch.autocast("cpu", enabled=False):
        sequence = torch.from_numpy(prepared.rgb).unsqueeze(0)
        original, original_map, original_gradient, feature_shape = _branch(classifier.model, sequence, target)
        flipped, flipped_map, flipped_gradient, _ = _branch(classifier.model, sequence.flip(3), target)
        difference = max(
            (values - torch.tensor(reference, dtype=torch.float32)).abs().max().item()
            for values, reference in (
                (original, prediction.original_probabilities), (flipped, prediction.flipped_probabilities),
                ((original + flipped) * 0.5, prediction.probabilities),
            )
        )
        if difference > SCORE_PARITY_ATOL or int(((original + flipped) * 0.5).argmax()) != target:
            raise ExplanationUnavailable("V4 attribution and prediction scores failed the parity check.")
        flipped_aligned = flipped_map.flip(-1)
        raw = (original_map + flipped_aligned).relu()
        _require_finite(raw, "V4 combined maps")
        low, high = raw.aminmax()
        if high == low:
            maps = torch.zeros((FRAME_COUNT, IMAGE_SIZE, IMAGE_SIZE))
            status = "all_zero" if high == 0 else "constant"
        else:
            normalized = (raw - low) / (high - low)
            maps = F.interpolate(normalized[:, None], size=(IMAGE_SIZE, IMAGE_SIZE),
                                 mode="bilinear", align_corners=False)[:, 0].clamp(0, 1)
            status = "varied"
        _require_finite(maps, "V4 normalized maps")
    return V4Attribution(maps, status, (original_gradient, flipped_gradient), difference,
                         (perf_counter() - started) * 1000, raw, original_map, flipped_aligned, feature_shape)


def render_crop_overlay(original: np.ndarray, frame: CropRecord, heatmap: Tensor) -> np.ndarray:
    left, top, right, bottom = frame.crop.xyxy
    if (original.dtype != np.uint8 or original.shape != (frame.original_height, frame.original_width, 3)
            or not (0 <= left < right <= frame.original_width and 0 <= top < bottom <= frame.original_height)
            or heatmap.shape != (IMAGE_SIZE, IMAGE_SIZE)):
        raise ExplanationUnavailable("Invalid V4 crop or heatmap geometry.")
    _require_finite(heatmap, "V4 overlay map")
    output = original.copy()
    if heatmap.min() < 0 or heatmap.max() > 1:
        raise ExplanationUnavailable("Invalid V4 overlay intensity.")
    if heatmap.min() == heatmap.max():
        return output
    aligned = cv2.resize(heatmap.numpy(), (right - left, bottom - top), interpolation=cv2.INTER_LINEAR)
    color = cv2.applyColorMap(np.rint(255 * aligned).astype(np.uint8), cv2.COLORMAP_INFERNO)
    alpha = (aligned * OPACITY)[..., None]
    crop = original[top:bottom, left:right]
    output[top:bottom, left:right] = np.rint(crop * (1 - alpha) + color * alpha).astype(np.uint8)
    return output
