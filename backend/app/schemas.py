"""
Pydantic schemas for the ShotSutra API.
"""

from typing import Literal

from pydantic import BaseModel, Field

from backend.app.models.cricshot_v4 import CHECKPOINT_EPOCH as V4_EPOCH, FRAME_COUNT as V4_FRAME_COUNT
from backend.app.services.video import FRAMES_PER_VIDEO


class HealthResponse(BaseModel):
    status: str = Field(..., description="API operational status", example="healthy")
    model_loaded: bool = Field(..., description="Whether the inference model is loaded", example=True)
    device: str = Field(..., description="Device used for inference (cuda or cpu)", example="cuda")


class ClassesResponse(BaseModel):
    classes: list[str] = Field(..., description="All supported cricket shot classes in model index order")
    count: int = Field(..., description="Total number of supported classes", example=15)


class PredictionEntrySchema(BaseModel):
    class_name: str = Field(..., description="Name of the cricket shot class", example="Cover Drive")
    class_index: int = Field(..., description="Index of the class in the model output", example=0)
    score: float = Field(..., description="Model softmax score (not a calibrated probability)", example=0.629883)


class PredictResponse(BaseModel):
    top_class: str = Field(..., description="Predicted top cricket shot class", example="Cover Drive")
    top_score: float = Field(..., description="Score for the top predicted class", example=0.629883)
    top5: list[PredictionEntrySchema] = Field(..., description="Top-5 predicted classes with scores")
    processing_time_ms: float = Field(..., description="Total end-to-end processing time in milliseconds", example=1450.5)
    device: str = Field(..., description="Compute device used for inference", example="cuda")
    checkpoint_epoch: int = Field(..., description="Epoch number of the loaded model checkpoint", example=6)


class ErrorResponse(BaseModel):
    detail: str = Field(..., description="Error message description")


class V4HealthResponse(BaseModel):
    model_version: Literal["v4"] = "v4"
    active_model_version: Literal["v3", "v4"]
    status: Literal["healthy", "not_ready", "inactive"]
    model_loaded: bool
    device: str | None = None
    checkpoint_epoch: Literal[V4_EPOCH] | None = None
    grad_cam_available: bool = False


class V4PredictResponse(BaseModel):
    top_class: str
    top_score: float = Field(description="Mean of the original and flipped model probabilities")
    top5: list[PredictionEntrySchema] = Field(min_length=5, max_length=5)
    all_scores: list[PredictionEntrySchema] = Field(min_length=15, max_length=15, description="Averaged scores in class-index order")
    model_version: Literal["v4"] = "v4"
    checkpoint_epoch: Literal[V4_EPOCH]
    device: str
    precision: Literal["cpu_fp32", "cuda_fp16_autocast"]
    tta_method: Literal["original_horizontal_flip_probability_mean"] = "original_horizontal_flip_probability_mean"
    sampled_frame_count: int = Field(description="Number of unique source indices requested")
    valid_frame_count: int = Field(description="Number of usable crops before resampling")
    input_frame_count: Literal[V4_FRAME_COUNT]
    processing_time_ms: float = Field(description="End-to-end prediction time after upload, in milliseconds")
    preprocessing_ms: float
    classification_ms: float = Field(description="Time for both TTA branches and score calculation")
    grad_cam_available: bool = False


STUDIO_MAX_IMAGE_BYTES = 64 * 1024
STUDIO_MAX_IMAGE_EDGE = 640
STUDIO_MAX_RESPONSE_BYTES = 4 * 1024 * 1024


class StudioImage(BaseModel):
    jpeg_base64: str = Field(max_length=4 * ((STUDIO_MAX_IMAGE_BYTES + 2) // 3))
    width: int = Field(ge=1, le=STUDIO_MAX_IMAGE_EDGE)
    height: int = Field(ge=1, le=STUDIO_MAX_IMAGE_EDGE)


class StudioDetection(BaseModel):
    xyxy: tuple[float, float, float, float] = Field(description="Box in original decoded frame pixels")
    score: float = Field(ge=0, le=1)


class StudioFrame(BaseModel):
    source_frame_index: int
    estimated_timestamp_s: float
    original_width: int
    original_height: int
    striker: StudioDetection
    bat: StudioDetection | None
    crop_xyxy: tuple[int, int, int, int] = Field(description="Half-open bounds in original frame pixels")
    crop_output_size: tuple[int, int]
    crop_interpolation: Literal["linear"]
    segmentation_available: bool
    original: StudioImage | None
    crop: StudioImage | None
    segmentation: StudioImage | None = Field(description="Compressed classifier input with masks, when available")


class StudioSample(BaseModel):
    sample_index: int
    retained_index: int = Field(description="Index into frames. Repeats refer to the same frame and images.")


class DetectionStudioResponse(BaseModel):
    timestamp_basis: Literal["zero_based_source_frame_index / nominal_fps"]
    nominal_fps: float
    encoding_ms: float
    frames: list[StudioFrame] = Field(min_length=1, max_length=V4_FRAME_COUNT)
    samples: list[StudioSample] = Field(min_length=V4_FRAME_COUNT, max_length=V4_FRAME_COUNT)


class V4StudioPredictResponse(V4PredictResponse):
    detection_studio: DetectionStudioResponse | None
    detection_studio_error: str | None = None


EXPLAIN_MAX_IMAGE_BYTES = 96 * 1024
EXPLAIN_MAX_IMAGE_EDGE = 640
EXPLAIN_MAX_RESPONSE_BYTES = 4 * 1024 * 1024 + 32 * 1024
_MAX_BASE64_LENGTH = 4 * ((EXPLAIN_MAX_IMAGE_BYTES + 2) // 3)


class ExplainedFrame(BaseModel):
    sample_index: int = Field(description="Zero-based index in the sampled clip")
    source_frame_index: int = Field(description="Zero-based decoder frame index")
    estimated_timestamp_s: float = Field(description="Source frame index divided by nominal FPS")
    original_width: int
    original_height: int
    image_width: int = Field(le=EXPLAIN_MAX_IMAGE_EDGE)
    image_height: int = Field(le=EXPLAIN_MAX_IMAGE_EDGE)
    original_jpeg_base64: str = Field(max_length=_MAX_BASE64_LENGTH, description="JPEG as bare base64")
    overlay_jpeg_base64: str = Field(max_length=_MAX_BASE64_LENGTH, description="Aligned JPEG overlay as bare base64")


class ExplainResponse(BaseModel):
    predicted: PredictionEntrySchema
    explained: PredictionEntrySchema
    processing_time_ms: float = Field(description="Preprocessing, model execution and image encoding")
    device: Literal["cpu"]
    checkpoint_epoch: int
    normalization: Literal["clip_wide_post_relu_min_max"] = "clip_wide_post_relu_min_max"
    map_status: Literal["varied", "all_zero", "constant"]
    colormap: Literal["inferno"] = "inferno"
    max_overlay_opacity: Literal[0.65] = 0.65
    frames: list[ExplainedFrame] = Field(min_length=FRAMES_PER_VIDEO, max_length=FRAMES_PER_VIDEO)


class V4FrameAttribution(BaseModel):
    raw_peak: float
    raw_mean: float
    positive_cell_fraction: float
    clip_relative_peak: float
    clip_relative_mean: float
    original_signed_mean: float
    flipped_signed_mean: float
    original_max_abs: float
    flipped_max_abs: float


class V4CropPreview(BaseModel):
    width: int = Field(ge=1, le=320)
    height: int = Field(ge=1, le=320)
    original_jpeg_base64: str = Field(max_length=_MAX_BASE64_LENGTH)
    overlay_jpeg_base64: str = Field(max_length=_MAX_BASE64_LENGTH)


class V4ExplainedFrame(ExplainedFrame):
    retained_index: int
    crop_xyxy: tuple[int, int, int, int]
    attribution: V4FrameAttribution
    crop_preview: V4CropPreview | None = None


class V4ExplainResponse(BaseModel):
    model_version: Literal["v4"] = "v4"
    predicted: PredictionEntrySchema
    explained: PredictionEntrySchema
    processing_time_ms: float
    attribution_ms: float
    device: Literal["cpu"] = "cpu"
    prediction_precision: Literal["cpu_fp32"] = "cpu_fp32"
    attribution_precision: Literal["cpu_fp32"] = "cpu_fp32"
    checkpoint_epoch: Literal[V4_EPOCH]
    target: Literal["mean_original_flip_probability"] = "mean_original_flip_probability"
    normalization: Literal["clip_wide_post_relu_min_max"] = "clip_wide_post_relu_min_max"
    map_status: Literal["varied", "all_zero", "constant"]
    colormap: Literal["inferno"] = "inferno"
    max_overlay_opacity: Literal[0.65] = 0.65
    nominal_fps: float
    timestamp_basis: Literal["zero_based_source_frame_index / nominal_fps"]
    gradient_max_abs: tuple[float, float] = Field(description="Original and flipped branch maximum absolute derivatives")
    score_max_abs_difference: float
    feature_shape: tuple[int, int, int] = Field(description="Final CNN channels, height and width per sample")
    frames: list[V4ExplainedFrame] = Field(min_length=V4_FRAME_COUNT, max_length=V4_FRAME_COUNT)
