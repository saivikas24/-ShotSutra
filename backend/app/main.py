"""
ShotSutra - Cricket Batting Shot Classification Platform
FastAPI Backend Application
"""

import asyncio
import logging
import os
import re
import sys
import tempfile
from base64 import b64encode
from contextlib import asynccontextmanager
from functools import partial
from pathlib import Path
from time import perf_counter

import cv2

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parents[2]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.app.schemas import (
    ClassesResponse,
    ErrorResponse,
    EXPLAIN_MAX_IMAGE_BYTES,
    EXPLAIN_MAX_IMAGE_EDGE,
    EXPLAIN_MAX_RESPONSE_BYTES,
    ExplainedFrame,
    ExplainResponse,
    HealthResponse,
    PredictResponse,
    PredictionEntrySchema,
    STUDIO_MAX_RESPONSE_BYTES,
    V4HealthResponse,
    V4ExplainResponse,
    V4ExplainedFrame,
    V4FrameAttribution,
    V4CropPreview,
    V4PredictResponse,
    V4StudioPredictResponse,
)
from backend.app.auth import InferenceAuth, verified_user
from backend.app.config import DEFAULT_MODEL_VERSION, ModelSettings, ModelVersion
from backend.app.request_policy import RequestPolicy, UploadProtection
from backend.app.models.cricshot_v4 import CHECKPOINT_EPOCH as V4_EPOCH, CLASSES as V4_CLASSES
from backend.app.services.inference import CLASSES, InferenceService
from backend.app.services.explainability import (
    ExplainabilityService, ExplanationBusy, ExplanationUnavailable, model_execution_slot,
)
from backend.app.services.pipeline_v4 import V4Pipeline
from backend.app.services.detection_studio import encode_detection_studio
from backend.app.services.explainability_v4 import render_crop_overlay
from backend.app.services.video import FRAMES_PER_VIDEO, VideoError, VideoValidationError, preprocess_video_for_explanation

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("shotsutra.api")

# Configuration
MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "50"))

if not 1 <= MAX_UPLOAD_SIZE_MB <= 50:
    raise ValueError("MAX_UPLOAD_SIZE_MB must be between 1 and 50.")

MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024
CHUNK_SIZE = 1024 * 1024  # 1 MB read chunk

ALLOWED_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}

request_policy = RequestPolicy.from_environment()

# The legacy V3 holder allocates weights only when V3 is selected at startup.
inference_service = InferenceService()
active_model_version: ModelVersion = DEFAULT_MODEL_VERSION
v4_pipeline: V4Pipeline | None = None
inference_lock = asyncio.Lock()


def sanitize_error(message: str) -> str:
    # Publish only known decoder messages or tightly scoped numeric diagnostics.
    if message in {
        "Could not open the uploaded video.", "Invalid video dimensions.", "Invalid video frame rate.",
        "Video contains no readable frames.", "Decoded frame exceeds the maximum allowed resolution.",
        "Decoded frame has invalid dimensions.", "Could not verify the sampled source frame position.",
        "Sampled frame is too narrow to resize.", "Video exceeds the maximum frame count.",
    } or re.fullmatch(
        r"Could not decode frame [0-9]+ of [0-9]+ in uploaded video\."
        r"|Video (?:resolution exceeds maximum allowed \([0-9]+x[0-9]+\)"
        r"|duration exceeds maximum allowed limit of [0-9]+ seconds)\.", message,
    ):
        return message
    return "Could not read uploaded video"


@asynccontextmanager
async def lifespan(app: FastAPI):
    global active_model_version, inference_service, v4_pipeline
    settings = ModelSettings.from_environment()
    active_model_version = settings.version
    logger.info("Initializing ShotSutra %s on %s", settings.version, settings.device)
    pipeline = None
    try:
        if settings.version == "v4":
            pipeline = V4Pipeline(device=settings.device)
            # Startup model selection is the operator's opt-in. The pipeline
            # verifies its fixed local artifact hashes before deserialization.
            pipeline.initialize(allow_trusted_deserialization=True)
            v4_pipeline = pipeline
        else:
            _load_v3(settings.device)
    except Exception as exc:
        if pipeline is not None:
            pipeline.close()
        if settings.version == "v3":
            inference_service = InferenceService()
        logger.error("Failed to initialize ShotSutra %s (%s)", settings.version, type(exc).__name__)
        raise RuntimeError(f"Startup failure: unable to initialize ShotSutra {settings.version}.") from None
    try:
        yield
    finally:
        # A cancelled request can leave its shielded worker running.
        async with inference_lock:
            if pipeline is not None:
                v4_pipeline = None
                pipeline.close()
            else:
                inference_service = InferenceService()


def _load_v3(device: str):
    # The existing V3 loader accepts only auto/cpu. Resolve the explicit CUDA
    # request first, adapt it for the synchronous load, and verify the result.
    previous = os.environ.get("SHOTSUTRA_DEVICE")
    os.environ["SHOTSUTRA_DEVICE"] = "cpu" if device == "cpu" else "auto"
    try:
        inference_service.load_model()
    finally:
        if previous is None:
            os.environ.pop("SHOTSUTRA_DEVICE", None)
        else:
            os.environ["SHOTSUTRA_DEVICE"] = previous
    if str(inference_service.device).split(":")[0] != device.split(":")[0]:
        raise RuntimeError("V3 did not initialize on the configured device.")


# Initialize FastAPI application
app = FastAPI(
    title="ShotSutra API",
    description="AI-powered cricket batting shot classification platform API",
    version="1.0.0",
    docs_url=None if request_policy.production else "/docs",
    redoc_url=None if request_policy.production else "/redoc",
    openapi_url=None if request_policy.production else "/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    UploadProtection, policy=request_policy,
    max_file_bytes=lambda: MAX_UPLOAD_SIZE_BYTES, worker_busy=lambda: inference_lock.locked(),
)
app.add_middleware(InferenceAuth)
app.add_middleware(
    CORSMiddleware,
    allow_origins=request_policy.origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
    expose_headers=["Retry-After"],
)


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    # Retain the 422 detail shape without echoing submitted input or exception context.
    detail = [
        {"loc": error["loc"], "msg": error["msg"], "type": error["type"]}
        for error in exc.errors()
    ]
    return JSONResponse({"detail": detail}, status_code=422)


@app.get(
    "/api/health", dependencies=[Depends(verified_user)],
    response_model=HealthResponse,
    tags=["System"],
    summary="Health check",
)
async def health_check(response: Response):
    """
    Check the health and readiness of the backend API and inference model.
    """
    _require_active_model("v3")
    model_loaded = inference_service.is_loaded

    if not model_loaded:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return HealthResponse(
        status="healthy" if model_loaded else "not_ready",
        model_loaded=model_loaded,
        device=str(inference_service.device) if inference_service.device else "unknown",
    )


@app.get(
    "/api/classes",
    response_model=ClassesResponse,
    tags=["Metadata"],
    summary="List supported cricket shot classes",
)
async def get_classes():
    """
    Return all 15 cricket shot classes in the exact order
    defined by the trained model.
    """
    return ClassesResponse(
        classes=CLASSES,
        count=len(CLASSES),
    )


def _delete_upload(path: str):
    try:
        Path(path).unlink(missing_ok=True)
    except OSError as exc:
        logger.error("Failed to remove temporary upload (%s)", type(exc).__name__)


def _run_uploaded_video(operation, path: str):
    # After submission, only the worker owns the temporary file.
    try:
        return operation(path)
    finally:
        _delete_upload(path)


def _worker_finished(future: asyncio.Future):
    try:
        if not future.cancelled():
            future.exception()  # Observe failures even if the HTTP task is gone.
    finally:
        inference_lock.release()


def _require_active_model(version: ModelVersion):
    if active_model_version != version:
        raise HTTPException(503, f"ShotSutra {version.upper()} is inactive. Active model: {active_model_version.upper()}.")


def _require_v3_ready():
    _require_active_model("v3")
    if not inference_service.is_loaded:
        raise HTTPException(503, "The prediction model is unavailable.")


async def _process_upload(video: UploadFile, operation, *, version: ModelVersion = "v3"):
    _require_active_model(version)
    if not video.filename:
        raise HTTPException(400, "No filename provided in upload.")
    file_ext = Path(video.filename).suffix.lower()
    if file_ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            400, f"Unsupported file format. Allowed formats: {', '.join(sorted(ALLOWED_EXTENSIONS))}"
        )

    # An uncontended asyncio.Lock acquires without suspending on this event loop.
    if inference_lock.locked():
        raise HTTPException(503, "Video processing is busy. Please retry.")
    await inference_lock.acquire()
    temp_path = None
    submitted = False
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext) as temp_file:
            temp_path = temp_file.name
        total_bytes = 0
        with open(temp_path, "wb") as output:
            while chunk := await video.read(CHUNK_SIZE):
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_SIZE_BYTES:
                    size_mb = f"{MAX_UPLOAD_SIZE_BYTES / 1_000_000:.6f}".rstrip("0").rstrip(".")
                    raise HTTPException(413, f"File size exceeds the {size_mb} MB limit.")
                output.write(chunk)
        if not total_bytes:
            raise HTTPException(400, "Uploaded video file is empty (0 bytes).")

        loop = asyncio.get_running_loop()
        future = loop.run_in_executor(None, _run_uploaded_video, operation, temp_path)
        submitted = True
        future.add_done_callback(_worker_finished)
        return await asyncio.shield(future)
    except VideoValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    except VideoError as exc:
        if version == "v4":
            # Fixed public messages keep decoder and model details out of V4 responses.
            if str(exc) == "No valid striker crops survived V4 preprocessing.":
                raise HTTPException(400, "No usable striker crop was detected in the video.") from exc
            if str(exc).startswith(("V4 detector", "V4 predictor", "V4 model returned")):
                logger.error("V4 preprocessing failed during model execution")
                raise HTTPException(500, "An internal error occurred while processing the video.") from exc
            raise HTTPException(400, "The video could not be processed. Check its format, duration and dimensions.") from exc
        raise HTTPException(400, sanitize_error(str(exc))) from exc
    except ExplanationBusy as exc:
        raise HTTPException(503, "Video processing is busy. Please retry.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Unexpected error during %s video processing (%s)", version, type(exc).__name__)
        detail = ("An internal error occurred while explaining the video."
                  if operation is _explain_video else "An internal error occurred while processing the video.")
        raise HTTPException(500, detail) from exc
    finally:
        if not submitted:
            if temp_path is not None:
                _delete_upload(temp_path)
            inference_lock.release()


def _jpeg_base64(image):
    for quality in (80, 65, 45):
        ok, buffer = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if not ok:
            break
        if buffer.nbytes <= EXPLAIN_MAX_IMAGE_BYTES:
            return b64encode(buffer).decode("ascii")
    raise ExplanationUnavailable("Could not encode an image within the JPEG limit.")


def _explain_video(path: str):
    _require_v3_ready()
    if str(inference_service.device) != "cpu":
        raise HTTPException(503, "AI Vision requires a CPU model. Configure SHOTSUTRA_DEVICE=cpu.")
    if inference_service.model is None:
        raise HTTPException(503, "The prediction model is unavailable.")

    start = perf_counter()
    clip, metadata, originals = preprocess_video_for_explanation(path)
    result = ExplainabilityService(inference_service.model).explain(clip, metadata)
    frames = []
    for record, original in zip(result.frames, originals, strict=True):
        overlay = result.render_overlay(record.sample_index, original)
        geometry = record.geometry
        width, height = geometry.original_width, geometry.original_height
        scale = min(1.0, EXPLAIN_MAX_IMAGE_EDGE / max(width, height))
        image_width, image_height = max(1, round(width * scale)), max(1, round(height * scale))
        if scale < 1:
            size = image_width, image_height
            original = cv2.resize(original, size, interpolation=cv2.INTER_AREA)
            overlay = cv2.resize(overlay, size, interpolation=cv2.INTER_AREA)
        frames.append(ExplainedFrame(
            sample_index=record.sample_index, source_frame_index=record.source_index,
            estimated_timestamp_s=record.estimated_timestamp_s,
            original_width=width, original_height=height,
            image_width=image_width, image_height=image_height,
            original_jpeg_base64=_jpeg_base64(original),
            overlay_jpeg_base64=_jpeg_base64(overlay),
        ))
    response = ExplainResponse(
        predicted=PredictionEntrySchema(class_name=CLASSES[result.predicted_index],
                                        class_index=result.predicted_index, score=result.predicted_score),
        explained=PredictionEntrySchema(class_name=CLASSES[result.target_index],
                                        class_index=result.target_index, score=result.target_score),
        processing_time_ms=round((perf_counter() - start) * 1000, 2),
        device="cpu", checkpoint_epoch=inference_service.checkpoint_epoch,
        map_status=result.map_status, frames=frames,
    )
    encoded = JSONResponse(response.model_dump(mode="json"), headers={"Cache-Control": "no-store"})
    if len(encoded.body) > EXPLAIN_MAX_RESPONSE_BYTES:
        raise ExplanationUnavailable("Explanation exceeds the JSON response limit.")
    return encoded


def _predict_video(path: str):
    _require_v3_ready()
    with model_execution_slot():
        return inference_service.predict(path)


@app.post(
    "/api/predict", dependencies=[Depends(verified_user)],
    response_model=PredictResponse,
    tags=["Inference"],
    summary="Classify cricket batting shot from video",
)
async def predict_shot(video: UploadFile = File(..., description="Cricket shot video file")):
    result = await _process_upload(video, _predict_video)
    return PredictResponse(
        top_class=result.top_class,
        top_score=result.top_score,
        top5=[
            PredictionEntrySchema(class_name=e.class_name, class_index=e.class_index, score=e.score)
            for e in result.top5
        ],
        processing_time_ms=result.processing_time_ms,
        device=result.device,
        checkpoint_epoch=result.checkpoint_epoch,
    )


@app.post(
    "/api/explain", dependencies=[Depends(verified_user)],
    response_model=ExplainResponse,
    tags=["Inference"],
    summary="Explain a video prediction with CPU Grad-CAM",
    description=(
        f"Returns {FRAMES_PER_VIDEO} frame pairs in sample order. Images are bare base64 JPEGs "
        f"with a maximum edge of {EXPLAIN_MAX_IMAGE_EDGE} pixels and at most "
        f"{EXPLAIN_MAX_IMAGE_BYTES} decoded bytes each. The JSON body is capped at "
        f"{EXPLAIN_MAX_RESPONSE_BYTES} bytes. The target is the predicted class. "
        "Maps share one post-ReLU min/max scale across the clip. Flat maps leave frames unhighlighted."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid video"},
        413: {"model": ErrorResponse, "description": "Upload size exceeded"},
        500: {"model": ErrorResponse, "description": "Explanation or encoding failed"},
        503: {"model": ErrorResponse, "description": "Model unavailable, unsupported device, or busy"},
    },
)
async def explain_shot(video: UploadFile = File(..., description="Cricket shot video file")):
    return await _process_upload(video, _explain_video)


@app.get("/api/v4/health", dependencies=[Depends(verified_user)], response_model=V4HealthResponse,
         responses={503: {"model": V4HealthResponse}}, tags=["System"])
async def v4_health(response: Response):
    active = active_model_version == "v4"
    pipeline = v4_pipeline if active else None
    if pipeline is None:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return V4HealthResponse(
        active_model_version=active_model_version,
        status="healthy" if pipeline is not None else ("not_ready" if active else "inactive"),
        model_loaded=pipeline is not None,
        device=pipeline.device if pipeline is not None else None,
        checkpoint_epoch=V4_EPOCH if pipeline is not None else None,
        grad_cam_available=bool(getattr(pipeline, "grad_cam_available", False)),
    )


def _predict_v4_video(path: str, *, include_detection_studio: bool = False) -> V4PredictResponse | JSONResponse:
    _require_active_model("v4")
    pipeline = v4_pipeline
    if pipeline is None:
        raise HTTPException(503, "The V4 prediction model is unavailable.")
    result = pipeline.predict(path, keep_originals=True) if include_detection_studio else pipeline.predict(path)
    pred, prepared = result.prediction, result.preprocessed
    prediction = V4PredictResponse(
        top_class=pred.predicted.class_name, top_score=pred.predicted.score,
        top5=[PredictionEntrySchema(class_name=entry.class_name, class_index=entry.class_index, score=entry.score)
              for entry in pred.top5],
        all_scores=[PredictionEntrySchema(class_name=name, class_index=index, score=score)
                    for index, (name, score) in enumerate(zip(V4_CLASSES, pred.probabilities, strict=True))],
        checkpoint_epoch=pred.checkpoint_epoch, device=pred.device, precision=pred.precision,
        sampled_frame_count=len(prepared.requested_indices),
        valid_frame_count=prepared.valid_frame_count, input_frame_count=len(prepared.samples),
        processing_time_ms=result.total_processing_ms, preprocessing_ms=result.preprocessing_ms,
        classification_ms=result.classification_ms,
        grad_cam_available=bool(getattr(pipeline, "grad_cam_available", False)),
    )
    if not include_detection_studio:
        return prediction

    headers = {"Cache-Control": "no-store"}
    try:
        studio = encode_detection_studio(prepared)
        response = JSONResponse(V4StudioPredictResponse(
            **prediction.model_dump(), detection_studio=studio,
        ).model_dump(mode="json"), headers=headers)
        if len(response.body) <= STUDIO_MAX_RESPONSE_BYTES:
            return response
        detail = "Detection Studio images exceeded the response size limit."
    except Exception as exc:
        logger.error("Detection Studio encoding failed (%s)", type(exc).__name__)
        detail = "Detection Studio images could not be prepared."
    return JSONResponse(V4StudioPredictResponse(
        **prediction.model_dump(), detection_studio=None, detection_studio_error=detail,
    ).model_dump(mode="json"), headers=headers)


@app.post("/api/v4/predict", dependencies=[Depends(verified_user)], response_model=V4StudioPredictResponse | V4PredictResponse, tags=["Inference"],
          responses={code: {"model": ErrorResponse} for code in (400, 413, 500, 503)})
async def predict_v4_shot(
    video: UploadFile = File(..., description="Cricket shot video file"),
    include_detection_studio: bool = False,
):
    _require_active_model("v4")
    if v4_pipeline is None:
        raise HTTPException(503, "The V4 prediction model is unavailable.")
    operation = partial(_predict_v4_video, include_detection_studio=True) if include_detection_studio else _predict_v4_video
    return await _process_upload(video, operation, version="v4")


def _explain_v4_video(path: str):
    pipeline = v4_pipeline
    if pipeline is None or not pipeline.grad_cam_available:
        raise HTTPException(503, "V4 AI Vision requires a loaded CPU FP32 model.")
    start = perf_counter()
    try:
        prediction, prepared, attribution = pipeline.explain(path)
        if prepared.originals_bgr is None:
            raise ExplanationUnavailable("Missing source frames.")
        frames = []
        encoded_originals = {}
        crop_previews = {}
        clip_low, clip_high = (bound.item() for bound in attribution.raw_maps.aminmax())
        clip_span = clip_high - clip_low
        for sample in prepared.samples:
            frame = sample.frame
            original = prepared.originals_bgr[frame.source_index]
            index = sample.sample_index
            overlay = render_crop_overlay(original, frame, attribution.maps[index])
            raw = attribution.raw_maps[index]
            original_signed = attribution.original_signed[index]
            flipped_signed = attribution.flipped_signed_aligned[index]
            peak, mean = raw.max().item(), raw.mean().item()
            left, top, right, bottom = frame.crop.xyxy
            crop_width, crop_height = right - left, bottom - top
            crop_scale = min(1.0, 320 / max(crop_width, crop_height))
            crop_size = max(1, round(crop_width * crop_scale)), max(1, round(crop_height * crop_scale))
            if sample.retained_index not in crop_previews:
                crop_previews[sample.retained_index] = _jpeg_base64(cv2.resize(
                    original[top:bottom, left:right], crop_size, interpolation=cv2.INTER_AREA,
                ))
            crop_preview = V4CropPreview(
                width=crop_size[0], height=crop_size[1],
                original_jpeg_base64=crop_previews[sample.retained_index],
                overlay_jpeg_base64=_jpeg_base64(cv2.resize(
                    overlay[top:bottom, left:right], crop_size, interpolation=cv2.INTER_AREA,
                )),
            )
            width, height = frame.original_width, frame.original_height
            scale = min(1.0, EXPLAIN_MAX_IMAGE_EDGE / max(width, height))
            size = max(1, round(width * scale)), max(1, round(height * scale))
            if sample.retained_index not in encoded_originals:
                preview = cv2.resize(original, size, interpolation=cv2.INTER_AREA) if scale < 1 else original
                encoded_originals[sample.retained_index] = _jpeg_base64(preview)
            if scale < 1:
                overlay = cv2.resize(overlay, size, interpolation=cv2.INTER_AREA)
                # Resampling can mix pixels across the crop boundary. Withhold
                # those boundary pixels by keeping only the interior in preview space.
                left, top, right, bottom = frame.crop.xyxy
                x1, y1 = -(-left * size[0] // width), -(-top * size[1] // height)
                x2, y2 = right * size[0] // width, bottom * size[1] // height
                source = cv2.resize(original, size, interpolation=cv2.INTER_AREA)
                source[y1:y2, x1:x2] = overlay[y1:y2, x1:x2]
                overlay = source
            frames.append(V4ExplainedFrame(
                sample_index=sample.sample_index, retained_index=sample.retained_index,
                source_frame_index=frame.source_index, estimated_timestamp_s=frame.estimated_timestamp_s,
                crop_xyxy=frame.crop.xyxy, original_width=width, original_height=height,
                image_width=size[0], image_height=size[1],
                original_jpeg_base64=encoded_originals[sample.retained_index],
                overlay_jpeg_base64=_jpeg_base64(overlay),
                crop_preview=crop_preview,
                attribution=V4FrameAttribution(
                    raw_peak=peak, raw_mean=mean, positive_cell_fraction=(raw > 0).float().mean().item(),
                    clip_relative_peak=(peak - clip_low) / clip_span if clip_span else 0.0,
                    clip_relative_mean=max(0.0, min(1.0, (mean - clip_low) / clip_span)) if clip_span else 0.0,
                    original_signed_mean=original_signed.mean().item(), flipped_signed_mean=flipped_signed.mean().item(),
                    original_max_abs=original_signed.abs().max().item(), flipped_max_abs=flipped_signed.abs().max().item(),
                ),
            ))
        score = prediction.predicted
        entry = PredictionEntrySchema(class_index=score.class_index, class_name=score.class_name, score=score.score)
        response = V4ExplainResponse(
            predicted=entry, explained=entry, checkpoint_epoch=prediction.checkpoint_epoch,
            processing_time_ms=(perf_counter() - start) * 1000, attribution_ms=attribution.attribution_ms,
            map_status=attribution.map_status, frames=frames, nominal_fps=prepared.nominal_fps,
            timestamp_basis=prepared.timestamp_basis, gradient_max_abs=attribution.gradient_max_abs,
            score_max_abs_difference=attribution.score_max_abs_difference,
            feature_shape=attribution.feature_shape,
        )
        encoded = JSONResponse(response.model_dump(mode="json"), headers={"Cache-Control": "no-store"})
        if len(encoded.body) > EXPLAIN_MAX_RESPONSE_BYTES:
            # Keep the existing full-frame response when crop previews exceed the budget.
            for frame in response.frames:
                frame.crop_preview = None
            encoded = JSONResponse(response.model_dump(mode="json"), headers={"Cache-Control": "no-store"})
        if len(encoded.body) > EXPLAIN_MAX_RESPONSE_BYTES:
            raise HTTPException(413, "V4 explanation images exceed the response size limit.")
        return encoded
    except ExplanationUnavailable as exc:
        logger.info("V4 AI Vision rejected an unvalidated explanation")
        raise HTTPException(503, "V4 AI Vision could not produce a validated explanation for this clip.") from exc


@app.post("/api/v4/explain", dependencies=[Depends(verified_user)], response_model=V4ExplainResponse, tags=["Inference"],
          responses={code: {"model": ErrorResponse} for code in (400, 413, 500, 503)})
async def explain_v4_shot(video: UploadFile = File(..., description="Cricket shot video file")):
    _require_active_model("v4")
    if v4_pipeline is None or not v4_pipeline.grad_cam_available:
        raise HTTPException(503, "V4 AI Vision requires a loaded CPU FP32 model.")
    return await _process_upload(video, _explain_v4_video, version="v4")
