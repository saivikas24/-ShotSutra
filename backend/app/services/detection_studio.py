"""Encode the artifacts captured by a single V4 prediction."""

from base64 import b64encode
from time import perf_counter

import cv2
import numpy as np

from ..schemas import (
    STUDIO_MAX_IMAGE_BYTES, STUDIO_MAX_IMAGE_EDGE, DetectionStudioResponse,
    StudioDetection, StudioFrame, StudioImage, StudioSample,
)
from .preprocessing_v4 import Detection, Image, V4PreprocessingResult


def _encode(image: Image) -> StudioImage | None:
    height, width = image.shape[:2]
    scale = min(1.0, STUDIO_MAX_IMAGE_EDGE / max(width, height))
    if scale < 1:
        width, height = max(1, round(width * scale)), max(1, round(height * scale))
        image = cv2.resize(image, (width, height), interpolation=cv2.INTER_AREA)
    for quality in (82, 65, 45):
        ok, encoded = cv2.imencode(".jpg", np.ascontiguousarray(image), [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ok and 0 < encoded.nbytes <= STUDIO_MAX_IMAGE_BYTES:
            return StudioImage(jpeg_base64=b64encode(encoded).decode("ascii"), width=width, height=height)
    return None


def _box(detection: Detection) -> StudioDetection:
    return StudioDetection(xyxy=tuple(float(value) for value in detection.xyxy), score=detection.score)


def encode_detection_studio(prepared: V4PreprocessingResult) -> DetectionStudioResponse:
    started = perf_counter()
    if prepared.originals_bgr is None or prepared.crops_bgr is None:
        raise ValueError("Detection Studio artifacts were not retained.")

    frames: dict[int, StudioFrame] = {}
    for sample in prepared.samples:
        retained = sample.retained_index
        if retained in frames:
            continue
        frame = sample.frame
        frames[retained] = StudioFrame(
            source_frame_index=frame.source_index,
            estimated_timestamp_s=frame.estimated_timestamp_s,
            original_width=frame.original_width,
            original_height=frame.original_height,
            striker=_box(frame.striker),
            bat=None if frame.bat is None else _box(frame.bat),
            crop_xyxy=frame.crop.xyxy,
            crop_output_size=frame.crop.output_size,
            crop_interpolation=frame.crop.interpolation,
            segmentation_available=frame.segmentation_available,
            original=_encode(prepared.originals_bgr[frame.source_index]),
            crop=_encode(prepared.crops_bgr[retained]),
            segmentation=_encode(prepared.bgr[sample.sample_index]) if frame.segmentation_available else None,
        )

    return DetectionStudioResponse(
        timestamp_basis=prepared.timestamp_basis,
        nominal_fps=prepared.nominal_fps,
        encoding_ms=(perf_counter() - started) * 1000,
        frames=[frames[index] for index in range(prepared.valid_frame_count)],
        samples=[StudioSample(sample_index=s.sample_index, retained_index=s.retained_index) for s in prepared.samples],
    )
