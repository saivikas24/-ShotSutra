"""V4 research preprocessing with injected models and source-frame provenance."""

from dataclasses import dataclass
from math import ceil, isfinite
from pathlib import Path
from typing import Literal, Protocol

import cv2
import numpy as np
import torch
from numpy.typing import NDArray

from ..models.cricshot_v4 import FRAME_COUNT, IMAGE_SIZE
from .video import (
    MAX_VIDEO_DURATION_SECONDS, MAX_VIDEO_FRAME_COUNT, MAX_VIDEO_HEIGHT, MAX_VIDEO_WIDTH,
    VideoError, open_video_capture,
)


BATCH_SIZE = 2
TIMESTAMP_BASIS = "zero_based_source_frame_index / nominal_fps"
Image = NDArray[np.uint8]


class PredictModel(Protocol):
    def predict(self, **kwargs): ...


@dataclass(frozen=True)
class Detection:
    xyxy: tuple[float, float, float, float]
    score: float


@dataclass(frozen=True)
class CropTransform:
    """Half-open source pixel bounds stretched directly to a square."""

    xyxy: tuple[int, int, int, int]
    output_size: tuple[int, int] = (IMAGE_SIZE, IMAGE_SIZE)
    interpolation: Literal["linear"] = "linear"

    @property
    def scale_xy(self) -> tuple[float, float]:
        x1, y1, x2, y2 = self.xyxy
        return self.output_size[0] / (x2 - x1), self.output_size[1] / (y2 - y1)


@dataclass(frozen=True)
class CropRecord:
    source_index: int
    estimated_timestamp_s: float
    original_width: int
    original_height: int
    striker: Detection
    bat: Detection | None
    crop: CropTransform
    segmentation_available: bool


@dataclass(frozen=True)
class SampleRecord:
    sample_index: int
    retained_index: int  # Repeated samples point to the same retained crop.
    frame: CropRecord


@dataclass(frozen=True)
class DecodeFailure:
    source_index: int
    reason: Literal["seek_failed", "decode_failed", "unverified_position"]


@dataclass(frozen=True)
class V4PreprocessingResult:
    rgb: Image  # [15, 224, 224, 3], contiguous; add a batch dimension for V4B.
    samples: tuple[SampleRecord, ...]
    valid_frame_count: int
    nominal_fps: float
    requested_indices: tuple[int, ...]
    decode_failures: tuple[DecodeFailure, ...]
    rejected_crop_indices: tuple[int, ...]
    # Opt-in source frames keyed by source_index, with one array per decoded frame.
    originals_bgr: dict[int, Image] | None
    timestamp_basis: str = TIMESTAMP_BASIS
    crops_bgr: tuple[Image, ...] | None = None  # Opt-in, in retained-index order.

    @property
    def bgr(self) -> Image:
        """Research-order channel view of the same sequence, without a copy."""
        return self.rgb[..., ::-1]


def _check_dimensions(width: float, height: float) -> None:
    if not (0 < width <= MAX_VIDEO_WIDTH and 0 < height <= MAX_VIDEO_HEIGHT):
        raise VideoError(f"Invalid video dimensions or resolution exceeds {MAX_VIDEO_WIDTH}x{MAX_VIDEO_HEIGHT}.")


def _decode(path: str | Path):
    if not Path(path).is_file():
        raise VideoError("Uploaded video file was not found.")
    cap = open_video_capture(path)
    frames: dict[int, Image] = {}
    failures: list[DecodeFailure] = []
    try:
        if not cap.isOpened():
            raise VideoError("Could not open the uploaded video.")
        _check_dimensions(cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        fps = cap.get(cv2.CAP_PROP_FPS)
        if not isfinite(total) or total < 1:
            raise VideoError("Video contains no readable frames.")
        if total > MAX_VIDEO_FRAME_COUNT:
            raise VideoError("Video exceeds the maximum frame count.")
        if not isfinite(fps) or fps <= 0:
            raise VideoError("Invalid nominal frame rate. Cannot verify duration or estimate timestamps.")
        if total / fps > MAX_VIDEO_DURATION_SECONDS:
            raise VideoError(f"Video duration exceeds {MAX_VIDEO_DURATION_SECONDS} seconds.")

        indices = tuple(int(index) for index in np.unique(np.linspace(0, int(total) - 1, FRAME_COUNT, dtype=int)))
        for index in indices:
            if not cap.set(cv2.CAP_PROP_POS_FRAMES, index):
                failures.append(DecodeFailure(index, "seek_failed"))
                continue
            ok, frame = cap.read()
            if not ok or frame is None:
                failures.append(DecodeFailure(index, "decode_failed"))
                continue
            if cap.get(cv2.CAP_PROP_POS_FRAMES) != index + 1:
                failures.append(DecodeFailure(index, "unverified_position"))
                continue
            if frame.ndim != 3 or frame.shape[2] != 3 or frame.dtype != np.uint8:
                raise VideoError("Decoded video frames must be uint8 BGR images.")
            _check_dimensions(frame.shape[1], frame.shape[0])
            frames[index] = frame
    except cv2.error as exc:
        raise VideoError("Could not open the uploaded video.") from exc
    finally:
        cap.release()
    if not frames:
        raise VideoError("No sampled frames could be decoded at verified source positions.")
    return frames, fps, indices, tuple(failures)


def _best_detection(result) -> Detection | None:
    boxes = result.boxes
    if len(boxes) == 0:
        return None
    index = int(boxes.conf.argmax().item())
    # Retain the detector's NumPy scalar precision through crop rounding.
    xyxy = tuple(boxes.xyxy[index].cpu().numpy())
    score = float(boxes.conf[index].item())
    if len(xyxy) != 4 or not all(isfinite(value) for value in (*xyxy, score)):
        raise VideoError("V4 detector returned an invalid bounding box.")
    return Detection(xyxy, score)


def _crop_transform(frame: Image, striker: Detection, bat: Detection | None) -> CropTransform | None:
    x1, y1, x2, y2 = striker.xyxy
    if bat is not None:
        bx1, by1, bx2, by2 = bat.xyxy
        x1, y1, x2, y2 = min(x1, bx1), min(y1, by1), max(x2, bx2), max(y2, by2)
    height, width = frame.shape[:2]
    padding = (x2 - x1) * 0.10
    left, top = max(0, int(x1 - padding)), max(0, int(y1))
    right, bottom = min(width, ceil(x2 + padding)), min(height, ceil(y2))
    if right <= left or bottom <= top:
        return None
    return CropTransform((left, top, right, bottom))


def _blend(crop: Image, result) -> tuple[Image, bool]:
    if result.masks is None:
        return crop, False
    masks = result.masks.data.cpu().numpy()
    classes = result.boxes.cls.cpu().numpy()
    overlay = crop.copy()
    for mask, label in zip(masks, classes, strict=True):
        active = cv2.resize(mask, (IMAGE_SIZE, IMAGE_SIZE), interpolation=cv2.INTER_NEAREST) > 0.5
        overlay[active] = (255, 0, 0) if int(label) == 0 else (0, 255, 0)
    return cv2.addWeighted(crop, 0.5, overlay, 0.5, 0), len(masks) > 0


class V4Preprocessor:
    """Use injected Ultralytics-compatible models. Serialize calls per model instance."""

    def __init__(
        self,
        player: PredictModel,
        bat: PredictModel,
        segmenter: PredictModel,
        *,
        device: str = "cpu",
    ) -> None:
        selected = torch.device(device)
        if selected.type == "cpu" and selected.index is None:
            self.device: str | int = "cpu"
        elif selected.type == "cuda" and selected.index is not None:
            if not torch.cuda.is_available() or selected.index >= torch.cuda.device_count():
                raise ValueError(f"Requested V4 CUDA device {device} is unavailable.")
            self.device = selected.index  # Ultralytics device ordinal, as in the research script.
        else:
            raise ValueError("V4 preprocessing requires cpu or an explicit CUDA device such as cuda:0.")
        self.half = selected.type == "cuda"
        self.player = player
        self.bat = bat
        self.segmenter = segmenter

    def _predict(self, model: PredictModel, frames: list[Image], **kwargs):
        for start in range(0, len(frames), BATCH_SIZE):
            batch = frames[start:start + BATCH_SIZE]
            results = list(model.predict(source=batch, device=self.device, half=self.half,
                                         verbose=False, conf=0.25, **kwargs))
            predictor = getattr(model, "predictor", None)
            if predictor is not None:
                expected_device = torch.device("cpu" if self.device == "cpu" else f"cuda:{self.device}")
                if predictor.device != expected_device or predictor.model.fp16 != self.half:
                    raise VideoError("V4 predictor did not honor the requested device and precision.")
            if len(results) != len(batch):
                raise VideoError("V4 model returned an unexpected number of frame results.")
            yield from results

    @torch.inference_mode()
    def preprocess(self, path: str | Path, *, keep_originals: bool = False) -> V4PreprocessingResult:
        originals, fps, indices, failures = _decode(path)
        frames = list(originals.values())
        strikers = [_best_detection(result) for result in self._predict(self.player, frames, classes=[0], imgsz=640)]
        bats = [_best_detection(result) for result in self._predict(self.bat, frames, classes=[0], max_det=1, imgsz=640)]
        crops: list[Image] = []
        records = []
        rejected = []
        for (index, frame), striker, bat in zip(originals.items(), strikers, bats, strict=True):
            transform = None if striker is None else _crop_transform(frame, striker, bat)
            if transform is None:
                rejected.append(index)
                continue
            x1, y1, x2, y2 = transform.xyxy
            crops.append(cv2.resize(frame[y1:y2, x1:x2], transform.output_size, interpolation=cv2.INTER_LINEAR))
            records.append((index, frame.shape[1], frame.shape[0], striker, bat, transform))
        del frames, frame
        if not crops:
            raise VideoError("No valid striker crops survived V4 preprocessing.")
        if not keep_originals:
            originals = None

        processed = []
        metadata = []
        segments = self._predict(self.segmenter, crops, imgsz=IMAGE_SIZE, retina_masks=True)
        for crop, record, result in zip(crops, records, segments, strict=True):
            image, has_masks = _blend(crop, result)
            processed.append(image)
            index, width, height, striker, bat, transform = record
            metadata.append(CropRecord(index, index / fps, width, height, striker, bat, transform, has_masks))

        mapping = np.linspace(0, len(processed) - 1, FRAME_COUNT).round().astype(int)
        # Stack channel-reversed views directly to allocate just one output array.
        rgb = np.ascontiguousarray(np.stack([processed[i][..., ::-1] for i in mapping]))
        samples = tuple(SampleRecord(sample, int(i), metadata[i]) for sample, i in enumerate(mapping))
        return V4PreprocessingResult(rgb, samples, len(processed), fps, indices, failures,
                                     tuple(rejected), originals, crops_bgr=tuple(crops) if keep_originals else None)
