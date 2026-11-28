"""Two-branch probability TTA for the locked V4 classifier."""

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import chain
from time import perf_counter

import numpy as np
import torch
from torch import Tensor, nn

from ..models.cricshot_v4 import CHECKPOINT_EPOCH, CLASSES, FRAME_COUNT, IMAGE_SIZE


@dataclass(frozen=True)
class V4Score:
    class_index: int
    class_name: str
    score: float


@dataclass(frozen=True)
class V4Prediction:
    predicted: V4Score
    top5: tuple[V4Score, ...]
    probabilities: tuple[float, ...]  # All three vectors follow CLASSES.
    original_probabilities: tuple[float, ...]
    flipped_probabilities: tuple[float, ...]
    device: str
    precision: str
    model_version: str
    checkpoint_epoch: int
    processing_time_ms: float  # Whole batch, including transfer and both forwards.


class V4InferenceService:
    """Use a caller-owned classifier already placed on the requested device."""

    def __init__(self, model: nn.Module, *, device: str, classes: Sequence[str] = CLASSES,
                 epoch: int = CHECKPOINT_EPOCH) -> None:
        if tuple(classes) != CLASSES:
            raise ValueError("Unexpected V4 class order.")
        if type(epoch) is not int or epoch != CHECKPOINT_EPOCH:
            raise ValueError("Expected V4 checkpoint epoch 20.")
        self.device = torch.device(device)
        if self.device.type == "cuda" and self.device.index is not None:
            if not torch.cuda.is_available() or self.device.index >= torch.cuda.device_count():
                raise ValueError(f"V4 device {self.device} is unavailable.")
        elif self.device != torch.device("cpu"):
            raise ValueError("V4 inference requires cpu or an explicit CUDA device such as cuda:0.")
        self.model = model
        self.epoch = epoch
        self._check_model()

    def _check_model(self) -> None:
        for tensor in chain(self.model.parameters(), self.model.buffers()):
            if tensor.device != self.device or (tensor.is_floating_point() and tensor.dtype != torch.float32):
                raise ValueError(f"V4 model parameters and buffers must be on {self.device} with FP32 floating tensors.")
        if any(module.training for module in self.model.modules()):
            raise ValueError("V4 classifier must be in evaluation mode.")

    @torch.no_grad()
    def predict(self, frames: Tensor | np.ndarray) -> tuple[V4Prediction, ...]:
        """Accept a batch or one unbatched RGB array from the V4 preprocessor."""
        started = perf_counter()
        if isinstance(frames, np.ndarray):
            frames = torch.from_numpy(np.ascontiguousarray(frames))
        if not isinstance(frames, Tensor):
            raise TypeError("Expected a NumPy array or PyTorch tensor.")
        if frames.ndim == 4:
            frames = frames.unsqueeze(0)
        if frames.ndim != 5 or not frames.shape[0] or frames.shape[1:] != (FRAME_COUNT, IMAGE_SIZE, IMAGE_SIZE, 3):
            raise ValueError("Expected RGB frames shaped [B, 15, 224, 224, 3] with B >= 1.")
        if frames.dtype != torch.uint8:
            raise TypeError("Expected RGB uint8 frames.")
        if frames.device.type != "cpu" and frames.device != self.device:
            raise ValueError("V4 input must be on CPU or the configured inference device.")
        self._check_model()
        frames = frames.to(self.device)
        cuda = self.device.type == "cuda"
        with torch.autocast(self.device.type, dtype=torch.float16 if cuda else None, enabled=cuda):
            original_logits = self.model(frames)
            flipped_logits = self.model(torch.flip(frames, dims=(3,)))
        # Disable any caller-owned autocast around the probability calculation.
        with torch.autocast(self.device.type, enabled=False):
            for name, logits in (("Original", original_logits), ("Flipped", flipped_logits)):
                if logits.shape != (len(frames), len(CLASSES)) or not logits.is_floating_point():
                    raise ValueError(f"{name} V4 logits must be floating point with shape [B, 15].")
                if logits.device != self.device or not torch.isfinite(logits).all():
                    raise ValueError(f"{name} V4 logits are non-finite or on the wrong device.")
            original = original_logits.float().softmax(dim=1)
            flipped = flipped_logits.float().softmax(dim=1)
            averaged = (original + flipped) * 0.5
            vectors = torch.stack((averaged, original, flipped), dim=1).cpu()
        if not torch.isfinite(vectors).all() or not torch.allclose(
            vectors.sum(dim=-1), torch.ones_like(vectors[..., 0]), atol=1e-6, rtol=0,
        ):
            raise ValueError("V4 probability vectors must be finite and sum to one.")

        elapsed_ms = (perf_counter() - started) * 1000
        predictions = []
        for average_row, original_row, flipped_row in vectors.tolist():
            # Stable ties prefer the earlier class, matching argmax.
            ranked = sorted(range(len(CLASSES)), key=lambda index: -average_row[index])[:5]
            top5 = tuple(V4Score(index, CLASSES[index], average_row[index]) for index in ranked)
            predictions.append(V4Prediction(
                predicted=top5[0], top5=top5, probabilities=tuple(average_row),
                original_probabilities=tuple(original_row), flipped_probabilities=tuple(flipped_row),
                device=str(self.device), precision="cuda_fp16_autocast" if cuda else "cpu_fp32",
                model_version="v4", checkpoint_epoch=self.epoch, processing_time_ms=elapsed_ms,
            ))
        return tuple(predictions)
