"""In-memory, CPU float32 Grad-CAM for one V3 clip.

The caller owns the loaded model. Future API wiring must use model_execution_slot
inside the synchronous prediction worker too, for the full duration of model use.
An async request lock alone can be released on cancellation before its worker
finishes. Admission is one active operation per process with no internal queue.

cuDNN GRU backward needs a training-mode forward; a live CUDA prediction model
cannot be borrowed for this CPU path. Select CPU at model startup to share it,
or leave explanations unavailable pending a separately validated GPU strategy.

For P05.03, start one CPU application process with one loaded model. In the
synchronous prediction worker, wrap the call to inference_service.predict in
model_execution_slot(). ExplainabilityService.explain acquires that slot itself.
Handle ExplanationBusy at admission; render requested frames after model use.
"""

from collections.abc import Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from itertools import chain
from math import isfinite
from numbers import Real
from threading import Lock, get_ident

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor, nn

from .inference import CLASSES
from .video import (FRAMES_PER_VIDEO, IMAGE_SIZE, LetterboxGeometry, SampledFrame,
                    dimensions_within_limits)


class ExplanationBusy(RuntimeError):
    """The process already has an active model execution."""


class ExplanationUnavailable(RuntimeError):
    """Model configuration or numerical results prevent a valid explanation."""


_execution_lock = Lock()


@contextmanager
def model_execution_slot():
    """Acquire in the worker thread, once per operation, including ordinary prediction."""
    if not _execution_lock.acquire(blocking=False):
        raise ExplanationBusy("Model execution is busy.")
    try:
        yield
    finally:
        _execution_lock.release()


@dataclass(frozen=True)
class ClipExplanation:
    predicted_index: int
    predicted_score: float
    target_index: int
    target_score: float
    frames: tuple[SampledFrame, ...]
    raw_maps: Tensor         # [sample, feature height, feature width], post-ReLU
    normalized_maps: Tensor  # [sample, input height, input width], clip-wide scale
    map_status: str          # varied, all_zero, or constant

    def _geometry(self, sample_index: int) -> LetterboxGeometry:
        if type(sample_index) is not int or not 0 <= sample_index < len(self.frames):
            raise ValueError("Invalid sample index.")
        g = self.frames[sample_index].geometry
        _validate_geometry(g)
        return g

    def original_size_map(self, sample_index: int) -> Tensor:
        """Remove letterboxing, then project only this map into source coordinates."""
        g = self._geometry(sample_index)
        x, y, w, h = g.content_xywh
        content = self.normalized_maps[sample_index, y:y + h, x:x + w]
        return F.interpolate(content[None, None], size=(g.original_height, g.original_width),
                             mode="bilinear", align_corners=False)[0, 0]

    def render_overlay(self, sample_index: int, original_bgr: np.ndarray,
                       opacity: float = 0.65) -> np.ndarray:
        """Return a new uint8 BGR overlay for the matching decoded source frame.

        The caller supplies frames[sample_index].source_index. Memory is bounded
        to one native frame and its scratch arrays per call. No frame is cached.
        """
        g = self._geometry(sample_index)
        if (not isinstance(original_bgr, np.ndarray) or original_bgr.dtype != np.uint8
                or original_bgr.shape != (g.original_height, g.original_width, 3)):
            raise ValueError("Expected a uint8 BGR frame matching the sampled source dimensions.")
        if isinstance(opacity, bool) or not isinstance(opacity, Real) or not 0 <= opacity <= 1:
            raise ValueError("Opacity must be a finite number from 0 to 1.")

        model_map = self.normalized_maps[sample_index]
        _require_finite(model_map, "overlay map")
        if model_map.shape != (IMAGE_SIZE, IMAGE_SIZE) or model_map.min() < 0 or model_map.max() > 1:
            raise ExplanationUnavailable("Invalid normalized overlay map.")
        raw = self.raw_maps[sample_index]
        x, y, w, h = g.content_xywh
        content = model_map[y:y + h, x:x + w]
        if opacity == 0 or raw.min() == raw.max() or content.min() == content.max():
            return original_bgr.copy()

        try:
            aligned = self.original_size_map(sample_index).numpy()
            intensity = np.rint(255 * aligned).astype(np.uint8)
            color = cv2.applyColorMap(intensity, cv2.COLORMAP_INFERNO)
            alpha = aligned * np.float32(opacity)
            return cv2.blendLinear(original_bgr, color, 1 - alpha, alpha)
        except (cv2.error, RuntimeError) as exc:
            raise ExplanationUnavailable("Could not render the Grad-CAM overlay.") from exc


def _validate_geometry(g: LetterboxGeometry):
    if (not isinstance(g, LetterboxGeometry)
            or type(g.original_width) is not int or g.original_width < 1
            or type(g.original_height) is not int or g.original_height < 1
            or not dimensions_within_limits(g.original_width, g.original_height)):
        raise ValueError("Invalid source dimensions for letterbox geometry.")
    if min(g.content_xywh[2:]) <= 0:
        raise ValueError("Letterbox content rectangle is empty.")


def _validate_inputs(clip: Tensor, frames: tuple[SampledFrame, ...], target: int | None):
    if clip.shape != (1, FRAMES_PER_VIDEO, 3, IMAGE_SIZE, IMAGE_SIZE):
        raise ValueError("Expected one 16-frame RGB clip at 224 x 224.")
    if clip.device.type != "cpu" or clip.dtype != torch.float32:
        raise ValueError("Grad-CAM requires a float32 CPU clip.")
    if not torch.isfinite(clip).all():
        raise ValueError("Clip contains non-finite pixels.")
    if target is not None and (type(target) is not int or not 0 <= target < len(CLASSES)):
        raise ValueError("Invalid target class index.")
    if len(frames) != FRAMES_PER_VIDEO:
        raise ValueError("Expected one metadata record per sampled frame.")
    for i, frame in enumerate(frames):
        if not isinstance(frame, SampledFrame):
            raise ValueError("Invalid sampled frame metadata.")
        if (type(frame.sample_index) is not int or frame.sample_index != i
                or type(frame.source_index) is not int or frame.source_index < 0):
            raise ValueError("Invalid sample or source index.")
        if (isinstance(frame.estimated_timestamp_s, bool) or not isinstance(frame.estimated_timestamp_s, Real)
                or not isfinite(frame.estimated_timestamp_s) or frame.estimated_timestamp_s < 0):
            raise ValueError("Invalid estimated timestamp.")
        if i and (frame.source_index < frames[i - 1].source_index or
                  frame.estimated_timestamp_s < frames[i - 1].estimated_timestamp_s):
            raise ValueError("Source frame metadata is out of order.")
        _validate_geometry(frame.geometry)


def _require_finite(tensor: Tensor, name: str):
    if not torch.isfinite(tensor).all():
        raise ExplanationUnavailable(f"Non-finite {name}; heatmaps withheld.")


class ExplainabilityService:
    def __init__(self, model: nn.Module):
        self.model = model

    def explain(self, clip: Tensor, frames: Sequence[SampledFrame],
                target_index: int | None = None) -> ClipExplanation:
        """Explain a complete forward using metadata from the same preprocessed clip."""
        with model_execution_slot(), torch.inference_mode(False), torch.no_grad():
            frames = tuple(frames)
            _validate_inputs(clip, frames, target_index)
            if any(module.training for module in self.model.modules()):
                raise ExplanationUnavailable("Grad-CAM requires an evaluation-mode model.")
            for tensor in chain(self.model.parameters(), self.model.buffers()):
                if tensor.device.type != "cpu" or (tensor.is_floating_point() and tensor.dtype != torch.float32):
                    raise ExplanationUnavailable("Grad-CAM requires a float32 CPU model.")
            with torch.autocast("cpu", enabled=False):
                return self._explain(clip, frames, target_index)

    def _explain(self, clip, frames, target_index):
        activation = None
        worker = get_ident()

        def capture(_layer, _args, output):
            nonlocal activation
            if get_ident() != worker:
                return None
            if activation is not None:
                raise ExplanationUnavailable("Target layer ran more than once.")
            if not isinstance(output, Tensor) or not output.is_floating_point() or output.numel() == 0:
                raise ExplanationUnavailable("Missing spatial activation for the sampled frames.")
            # Start the derivative at the CNN output. No CNN weight gradients needed.
            activation = output.detach().requires_grad_(True)
            return activation

        with self.model.cnn[-1].register_forward_hook(capture), torch.enable_grad():
            # A clip created under inference_mode cannot be saved for backward.
            inputs = clip.clone() if clip.is_inference() else clip.detach()
            logits = self.model(inputs)
            if logits.shape != (1, len(CLASSES)):
                raise ExplanationUnavailable("Unexpected V3 logit dimensions.")
            if activation is None or activation.ndim != 4 or activation.shape[0] != len(frames):
                raise ExplanationUnavailable("Missing spatial activation for the sampled frames.")
            _require_finite(logits, "class logits")
            _require_finite(activation, "spatial activations")
            predicted = int(logits.detach().argmax(dim=1))
            target = predicted if target_index is None else target_index
            if not logits.requires_grad:
                raise ExplanationUnavailable("Target logit is disconnected.")
            gradient, = torch.autograd.grad(logits[0, target], activation, allow_unused=True)
        if gradient is None:
            raise ExplanationUnavailable("Target logit is disconnected from the spatial layer.")
        _require_finite(gradient, "spatial gradients")
        raw = (gradient.mean(dim=(-2, -1), keepdim=True) * activation.detach()).sum(dim=1)
        _require_finite(raw, "weighted maps")
        raw = raw.relu()
        enlarged = F.interpolate(raw[:, None], size=clip.shape[-2:], mode="bilinear",
                                 align_corners=False)[:, 0]
        _require_finite(enlarged, "resized maps")
        low, high = raw.aminmax()
        if high > low:
            normalized = ((enlarged - low) / (high - low)).clamp(0, 1)
            status = "varied"
        else:
            normalized = torch.zeros_like(enlarged)
            status = "all_zero" if high == 0 else "constant"
        _require_finite(normalized, "normalized maps")
        scores = logits.detach().softmax(dim=1)[0]
        return ClipExplanation(predicted, scores[predicted].item(), target, scores[target].item(),
                               frames, raw, normalized, status)
