"""
Video preprocessing service for ShotSutra.

Extracts 16 uniformly-spaced frames from an uploaded video file,
resizes each frame to 224x224 with aspect-ratio-preserving padding,
and converts to a normalized tensor ready for model inference.

This replicates the exact preprocessing used during dataset
preparation (dataset/metadata/extract_all_frames.py) and training
(src/dataset.py), minus training-only augmentation (ColorJitter).

Frame sampling:
    source_index = round(i * (total_frames - 1) / 15) for i in 0..15

Resizing:
    scale = min(224 / w, 224 / h)
    Resize with cv2.INTER_AREA, then pad with black (0, 0, 0)
    using cv2.copyMakeBorder to reach 224x224.

Normalization:
    ImageNet mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]
    (EfficientNet_B0_Weights.DEFAULT)
"""

from dataclasses import dataclass
from math import isfinite

import cv2
import numpy as np
import torch
from torchvision import transforms
from pathlib import Path

# Must match extract_all_frames.py exactly.
IMAGE_SIZE = 224
FRAMES_PER_VIDEO = 16
# Production video safety limits
MAX_VIDEO_DURATION_SECONDS = 20
VIDEO_DURATION_TOLERANCE_SECONDS = 0.001
MAX_VIDEO_LONG_SIDE = 1920
MAX_VIDEO_SHORT_SIDE = 1080
MAX_VIDEO_PIXELS = 2_073_600
MAX_VIDEO_FRAME_COUNT = 14_400


# ImageNet normalization used by EfficientNet_B0_Weights.DEFAULT.
# Verified: torchvision EfficientNet_B0_Weights.DEFAULT.transforms()
# produces mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225].
NORMALIZE = transforms.Normalize(
    mean=[0.485, 0.456, 0.406],
    std=[0.229, 0.224, 0.225],
)

TO_TENSOR = transforms.ToTensor()


class VideoError(Exception):
    """Raised when a video file cannot be processed."""
    pass


class VideoValidationError(VideoError):
    """A video validation failure with a user-facing message."""


VIDEO_DECODE_ERROR = "Could not decode the uploaded video. Try re-exporting the clip."


def dimensions_within_limits(width: float, height: float) -> bool:
    return (max(width, height) <= MAX_VIDEO_LONG_SIDE and min(width, height) <= MAX_VIDEO_SHORT_SIDE
            and width * height <= MAX_VIDEO_PIXELS)


def validate_video_dimensions(width: float, height: float) -> None:
    if not (isfinite(width) and isfinite(height) and width >= 1 and height >= 1):
        raise VideoValidationError("Invalid video dimensions.")
    if not dimensions_within_limits(width, height):
        raise VideoValidationError(
            f"Video resolution exceeds {MAX_VIDEO_LONG_SIDE} × {MAX_VIDEO_SHORT_SIDE} pixels "
            "in either orientation."
        )


def validate_video_duration(frame_count: float, fps: float) -> None:
    if not isfinite(fps) or fps <= 0:
        raise VideoValidationError("Invalid video frame rate. Could not verify clip duration.")
    if frame_count / fps > MAX_VIDEO_DURATION_SECONDS + VIDEO_DURATION_TOLERANCE_SECONDS:
        raise VideoValidationError(f"Video duration exceeds {MAX_VIDEO_DURATION_SECONDS} seconds.")


def open_video_capture(video_path: str | Path):
    """Reject non-video headers before handing a local file to OpenCV."""
    path = Path(video_path)
    try:
        with path.open("rb") as video:
            header = video.read(12)
        extension = path.suffix.lower()
        if extension == ".avi":
            supported = header[:4] == b"RIFF" and header[8:12] == b"AVI "
        elif extension in {".mkv", ".webm"}:
            supported = header.startswith(b"\x1a\x45\xdf\xa3")
        elif extension in {".mp4", ".mov"}:
            supported = len(header) == 12 and header[4:8] in {b"ftyp", b"moov", b"mdat", b"free", b"wide", b"skip"}
        else:
            supported = False
        if supported:
            return cv2.VideoCapture(str(path))
    except (OSError, cv2.error) as exc:
        raise VideoValidationError(VIDEO_DECODE_ERROR) from exc
    raise VideoValidationError("The file does not match a supported video format.")


@dataclass(frozen=True)
class LetterboxGeometry:
    original_width: int
    original_height: int

    @property
    def model_size(self) -> tuple[int, int]:
        return IMAGE_SIZE, IMAGE_SIZE

    @property
    def content_xywh(self) -> tuple[int, int, int, int]:
        scale = min(IMAGE_SIZE / self.original_width, IMAGE_SIZE / self.original_height)
        w, h = round(self.original_width * scale), round(self.original_height * scale)
        return (IMAGE_SIZE - w) // 2, (IMAGE_SIZE - h) // 2, w, h

    @property
    def padding_ltrb(self) -> tuple[int, int, int, int]:
        x, y, w, h = self.content_xywh
        return x, y, IMAGE_SIZE - x - w, IMAGE_SIZE - y - h


@dataclass(frozen=True)
class SampledFrame:
    sample_index: int
    source_index: int
    estimated_timestamp_s: float  # Zero-based source index divided by nominal FPS.
    geometry: LetterboxGeometry


def resize_with_padding(frame: np.ndarray) -> np.ndarray:
    """
    Resize a frame to IMAGE_SIZE x IMAGE_SIZE preserving
    aspect ratio, then pad the shorter dimension with black.

    Identical to extract_all_frames.resize_with_padding.

    Args:
        frame: BGR numpy array from cv2.VideoCapture.read().

    Returns:
        Resized and padded BGR numpy array of shape
        (IMAGE_SIZE, IMAGE_SIZE, 3).
    """
    h, w = frame.shape[:2]

    left, top, new_w, new_h = LetterboxGeometry(w, h).content_xywh

    resized = cv2.resize(
        frame,
        (new_w, new_h),
        interpolation=cv2.INTER_AREA,
    )

    bottom = IMAGE_SIZE - new_h - top
    right = IMAGE_SIZE - new_w - left

    return cv2.copyMakeBorder(
        resized,
        top,
        bottom,
        left,
        right,
        cv2.BORDER_CONSTANT,
        value=(0, 0, 0),
    )


def extract_frames(video_path: str) -> list[np.ndarray]:
    """
    Extract FRAMES_PER_VIDEO uniformly-spaced frames from a video.

    Sampling formula (identical to extract_all_frames.py):
        source_index = round(i * (total_frames - 1) / (FRAMES_PER_VIDEO - 1))

    All processing is in-memory. Nothing is written to disk.

    Args:
        video_path: Absolute path to the video file.

    Returns:
        List of 16 BGR numpy arrays, each (224, 224, 3).

    Raises:
        VideoError: If the file cannot be opened, has no frames,
            or a frame cannot be decoded.
    """
    return _extract_frames(video_path, metadata=None)


def _extract_frames(video_path: str, metadata: list[SampledFrame] | None,
                    originals: list[np.ndarray] | None = None) -> list[np.ndarray]:
    if not Path(video_path).is_file():
        raise VideoError("Uploaded video file was not found.")

    cap = open_video_capture(video_path)
    try:
        if not cap.isOpened():
            raise VideoValidationError(VIDEO_DECODE_ERROR)
        # Read video metadata
        width = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
        height = cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
        fps = cap.get(cv2.CAP_PROP_FPS)
        frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT)

        validate_video_dimensions(width, height)

        # Validate frame count
        if not isfinite(frame_count) or frame_count < 1:
            raise VideoValidationError("Video contains no readable frames.")
        if frame_count > MAX_VIDEO_FRAME_COUNT:
            raise VideoValidationError("Video exceeds the maximum frame count.")
        validate_video_duration(frame_count, fps)
        total_frames = int(frame_count)

        frames = []

        for i in range(FRAMES_PER_VIDEO):
            source_index = round(
                i * (total_frames - 1) / (FRAMES_PER_VIDEO - 1)
            )

            seek_ok = cap.set(cv2.CAP_PROP_POS_FRAMES, source_index)
            if not seek_ok:
                raise VideoError("Could not verify the sampled source frame position.")
            success, frame = cap.read()

            if not success or frame is None:
                raise VideoValidationError(VIDEO_DECODE_ERROR)

            # Validate actual decoded frame dimensions
            if frame.ndim != 3 or frame.shape[2] != 3 or frame.dtype != np.uint8:
                raise VideoValidationError(VIDEO_DECODE_ERROR)
            frame_height, frame_width = frame.shape[:2]
            validate_video_dimensions(frame_width, frame_height)

            if min(LetterboxGeometry(frame_width, frame_height).content_xywh[2:]) <= 0:
                raise VideoError("Sampled frame is too narrow to resize.")
            if metadata is not None:
                if cap.get(cv2.CAP_PROP_POS_FRAMES) != source_index + 1:
                    raise VideoError("Could not verify the sampled source frame position.")
                metadata.append(SampledFrame(i, source_index, source_index / fps,
                                             LetterboxGeometry(frame_width, frame_height)))
            if originals is not None:
                originals.append(frame)
            frame = resize_with_padding(frame)
            frames.append(frame)

    except cv2.error as exc:
        raise VideoValidationError(VIDEO_DECODE_ERROR) from exc
    finally:
        cap.release()

    if len(frames) != FRAMES_PER_VIDEO:
        raise VideoError(
            f"Expected {FRAMES_PER_VIDEO} frames, "
            f"extracted {len(frames)}"
        )

    return frames


def frames_to_tensor(frames: list[np.ndarray]) -> torch.Tensor:
    """
    Convert a list of BGR OpenCV frames to a normalized tensor.

    Steps for each frame:
        1. BGR to RGB (cv2 reads BGR; PIL/ToTensor expects RGB).
        2. transforms.ToTensor() — converts HWC uint8 [0,255]
           to CHW float32 [0.0, 1.0].
        3. Normalize with ImageNet mean/std.

    The ToTensor + Normalize pipeline is identical to
    CricketVideoDataset.__getitem__ (which loads PIL RGB images
    and applies the same ToTensor → Normalize).

    Args:
        frames: List of 16 BGR numpy arrays, each (224, 224, 3).

    Returns:
        Tensor of shape [1, 16, 3, 224, 224] (batch size 1).
    """
    tensors = []

    for frame in frames:
        # Convert BGR (OpenCV) to RGB (training pipeline uses PIL RGB).
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)

        # ToTensor: HWC uint8 → CHW float32 [0, 1].
        tensor = TO_TENSOR(rgb)

        # Normalize: ImageNet mean/std.
        tensor = NORMALIZE(tensor)

        tensors.append(tensor)

    # Stack to [16, 3, 224, 224], then add batch dim.
    video_tensor = torch.stack(tensors).unsqueeze(0)

    return video_tensor


def preprocess_video(video_path: str) -> torch.Tensor:
    """
    Full preprocessing pipeline: video file → model-ready tensor.

    Args:
        video_path: Path to the video file.

    Returns:
        Tensor of shape [1, 16, 3, 224, 224].

    Raises:
        VideoError: If the video cannot be processed.
    """
    frames = extract_frames(video_path)
    return frames_to_tensor(frames)


def preprocess_video_with_metadata(video_path: str) -> tuple[torch.Tensor, tuple[SampledFrame, ...]]:
    """Produce the usual clip and ordered geometry from the same decode pass."""
    metadata = []
    frames = _extract_frames(video_path, metadata)
    return frames_to_tensor(frames), tuple(metadata)


def preprocess_video_for_explanation(
    video_path: str,
) -> tuple[torch.Tensor, tuple[SampledFrame, ...], list[np.ndarray]]:
    """Keep the exact decoded BGR frames used to build the model input."""
    metadata: list[SampledFrame] = []
    originals: list[np.ndarray] = []
    frames = _extract_frames(video_path, metadata, originals)
    return frames_to_tensor(frames), tuple(metadata), originals
