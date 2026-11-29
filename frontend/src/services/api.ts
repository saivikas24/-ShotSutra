/**
 * API Service for communicating with the ShotSutra FastAPI backend.
 * Uses relative URL path '/api' routed via Vite development proxy
 * to http://127.0.0.1:8000.
 */

import { modelApiBase, modelLabel, modelProfile, modelVersion } from '../modelConfig';
import type { ExplainedFrame, ExplainResponse } from '../types/explanation';
import type { DetectionStudioData, StudioDetection, StudioFrame, StudioImage } from '../types/detectionStudio';
import type { ModelHealth, Prediction, PredictionEntry, PredictResponse, V4HealthResponse, V4PredictResponse } from '../types/prediction';
import { validVideoDimensions } from '../utils/videoValidation';


export class ApiError extends Error {
  public statusCode?: number;
  public details?: unknown;

  constructor(message: string, statusCode?: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Upload a cricket video file for batting shot classification.
 *
 * @param videoFile Raw File object (MP4 or AVI)
 * @returns Prediction from the explicitly configured model
 */
type SessionBearer = () => Promise<string>;
async function authHeaders(session: SessionBearer) {
  try {
    return { Authorization: await session() };
  } catch {
    throw new ApiError('Sign in to use the Analyzer.', 401);
  }
}

export async function predictVideo(videoFile: File, signal: AbortSignal, includeDetectionStudio: boolean, session: SessionBearer): Promise<Prediction> {
  const headers = await authHeaders(session);
  const formData = new FormData();
  formData.append('video', videoFile);

  try {
    // Note: Do NOT manually set 'Content-Type'. The browser automatically sets
    // 'multipart/form-data; boundary=...' with the correct multi-part boundary string.
    const studioRequested = modelVersion === 'v4' && includeDetectionStudio;
    const query = studioRequested ? '?include_detection_studio=true' : '';
    const response = await fetch(`${modelApiBase}/predict${query}`, {
      method: 'POST',
      headers,
      body: formData,
      signal,
    });

    if (!response.ok) {
      let errorMessage = `Server error (HTTP ${response.status})`;
      try {
        const errorData = await response.json();
        if (errorData && typeof errorData.detail === 'string') {
          errorMessage = errorData.detail;
        } else if (errorData && Array.isArray(errorData.detail)) {
          errorMessage = errorData.detail.map((d: { msg?: string }) => d.msg || '').join(', ');
        }
      } catch {
        // Fall back to HTTP status text if response is not JSON
        errorMessage = response.statusText || errorMessage;
      }

      if (modelVersion === 'v4' && /no usable striker crop/i.test(errorMessage)) {
        errorMessage += ' Try a clip that clearly shows the batter from a match-style camera angle.';
      } else if (response.status === 503 && /inactive|unavailable/i.test(errorMessage)) {
        errorMessage += ` The ${modelLabel} analysis service is unavailable. Try again when it is ready.`;
      }
      throw new ApiError(errorMessage, response.status);
    }

    const data: unknown = await response.json();
    if (modelVersion === 'v4' && isV4Prediction(data)) {
      if (!studioRequested) return data;
      if (isDetectionStudio(data.detection_studio, data.valid_frame_count)) return data;
      return {
        ...data,
        detection_studio: null,
        detection_studio_error: typeof data.detection_studio_error === 'string'
          ? data.detection_studio_error : 'The backend did not return a usable Detection Studio gallery.',
      };
    }
    if (modelVersion === 'v3' && isPrediction(data) && record(data) && !('model_version' in data)) {
      return { ...data, model_version: 'v3' };
    }
    throw new ApiError(`The server returned an invalid ${modelLabel} prediction response.`);
  } catch (error) {
    if (signal.aborted || error instanceof ApiError) {
      throw error;
    }

    // Network / fetch connectivity failure
    const isNetworkError = error instanceof TypeError && error.message.includes('fetch');
    const userMessage = isNetworkError
      ? 'Could not reach the analysis service. Check your connection and try again.'
      : (error instanceof Error ? error.message : 'An unexpected error occurred during prediction.');

    throw new ApiError(userMessage);
  }
}

const MAX_BASE64_IMAGE_LENGTH = 128 * 1024;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberInRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const integerInRange = (value: unknown, min: number, max: number): value is number =>
  numberInRange(value, min, max) && Number.isSafeInteger(value);

function isPredictionEntry(value: unknown): value is PredictionEntry {
  return record(value) && typeof value.class_name === 'string' && value.class_name.trim().length > 0 &&
    integerInRange(value.class_index, 0, 14) && numberInRange(value.score, 0, 1);
}

function isPrediction(value: unknown): value is PredictResponse {
  return record(value) && typeof value.top_class === 'string' && value.top_class.trim().length > 0 &&
    numberInRange(value.top_score, 0, 1) && typeof value.device === 'string' && value.device.length > 0 &&
    integerInRange(value.checkpoint_epoch, 0, Number.MAX_SAFE_INTEGER) &&
    numberInRange(value.processing_time_ms, 0, Number.MAX_VALUE) &&
    Array.isArray(value.top5) && value.top5.length === 5 && value.top5.every(isPredictionEntry);
}

function isV4Prediction(value: unknown): value is V4PredictResponse {
  if (!record(value) || !isPrediction(value)) return false;
  const { all_scores, top5 } = value;
  return value.model_version === 'v4' && value.checkpoint_epoch === 20 && typeof value.grad_cam_available === 'boolean' &&
    (value.precision === 'cpu_fp32' || value.precision === 'cuda_fp16_autocast') &&
    value.tta_method === 'original_horizontal_flip_probability_mean' &&
    integerInRange(value.sampled_frame_count, 1, 15) &&
    integerInRange(value.valid_frame_count, 1, value.sampled_frame_count) && value.input_frame_count === 15 &&
    numberInRange(value.preprocessing_ms, 0, Number.MAX_VALUE) &&
    numberInRange(value.classification_ms, 0, Number.MAX_VALUE) &&
    Array.isArray(all_scores) && all_scores.length === 15 &&
    all_scores.every((entry: unknown, index) => isPredictionEntry(entry) && entry.class_index === index) &&
    top5[0].class_name === value.top_class && top5[0].score === value.top_score &&
    new Set(top5.map((entry) => entry.class_index)).size === 5 &&
    top5.every((entry, index) => {
      const score = all_scores[entry.class_index];
      return entry.class_name === score.class_name && entry.score === score.score &&
        (index === 0 || entry.score <= top5[index - 1].score);
    });
}

function isBase64Jpeg(value: unknown, limit = MAX_BASE64_IMAGE_LENGTH): value is string {
  if (typeof value !== 'string' || value.length < 8 || value.length > limit ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  // Check the decoded JPEG envelope without retaining decoded copies of all the images.
  return atob(value.slice(0, 4)) === '\xff\xd8\xff' &&
    atob(value.slice(-8)).endsWith('\xff\xd9');
}

function isStudioImage(value: unknown): value is StudioImage {
  const maxBase64Length = 4 * Math.ceil(64 * 1024 / 3);
  return record(value) && integerInRange(value.width, 1, 640) && integerInRange(value.height, 1, 640) &&
    isBase64Jpeg(value.jpeg_base64, maxBase64Length);
}

function isStudioBox(value: unknown): value is StudioDetection {
  return record(value) && numberInRange(value.score, 0, 1) && Array.isArray(value.xyxy) &&
    value.xyxy.length === 4 && value.xyxy.every(Number.isFinite);
}

function hasValidSourceDimensions(value: Record<string, unknown>): value is Record<string, unknown> & {
  original_width: number;
  original_height: number;
} {
  return validVideoDimensions(value.original_width, value.original_height);
}

function isStudioFrame(value: unknown): value is StudioFrame {
  if (!record(value) || !hasValidSourceDimensions(value) ||
      !Array.isArray(value.crop_xyxy) || value.crop_xyxy.length !== 4 ||
      !Array.isArray(value.crop_output_size) || value.crop_output_size.length !== 2) return false;
  const [left, top, right, bottom] = value.crop_xyxy;
  return integerInRange(value.source_frame_index, 0, Number.MAX_SAFE_INTEGER) &&
    numberInRange(value.estimated_timestamp_s, 0, 120) &&
    integerInRange(left, 0, value.original_width - 1) && integerInRange(right, left + 1, value.original_width) &&
    integerInRange(top, 0, value.original_height - 1) && integerInRange(bottom, top + 1, value.original_height) &&
    value.crop_output_size[0] === 224 && value.crop_output_size[1] === 224 && value.crop_interpolation === 'linear' &&
    isStudioBox(value.striker) && (value.bat === null || isStudioBox(value.bat)) &&
    typeof value.segmentation_available === 'boolean' &&
    (value.segmentation_available || value.segmentation === null) &&
    [value.original, value.crop, value.segmentation].every(image => image === null || isStudioImage(image));
}

function isDetectionStudio(value: unknown, validCount: number): value is DetectionStudioData {
  if (!record(value) || value.timestamp_basis !== 'zero_based_source_frame_index / nominal_fps' ||
      !numberInRange(value.nominal_fps, Number.MIN_VALUE, Number.MAX_VALUE) ||
      !numberInRange(value.encoding_ms, 0, Number.MAX_VALUE) ||
      !Array.isArray(value.frames) || value.frames.length !== validCount || !value.frames.every(isStudioFrame) ||
      !Array.isArray(value.samples) || value.samples.length !== 15) return false;
  const indices: number[] = [];
  for (const [index, sample] of value.samples.entries()) {
    if (!record(sample) || sample.sample_index !== index || !integerInRange(sample.retained_index, 0, validCount - 1) ||
        (index > 0 && sample.retained_index < indices[index - 1])) return false;
    indices.push(sample.retained_index);
  }
  return new Set(indices).size === validCount;
}

function isExplainedFrame(value: unknown, index: number): value is ExplainedFrame {
  return record(value) && value.sample_index === index &&
    integerInRange(value.source_frame_index, 0, Number.MAX_SAFE_INTEGER) &&
    numberInRange(value.estimated_timestamp_s, 0, Number.MAX_VALUE) &&
    hasValidSourceDimensions(value) &&
    integerInRange(value.image_width, 1, Math.min(640, value.original_width)) &&
    integerInRange(value.image_height, 1, Math.min(640, value.original_height)) &&
    isBase64Jpeg(value.original_jpeg_base64) && isBase64Jpeg(value.overlay_jpeg_base64);
}

function isAttributionPreview(frame: Record<string, unknown>): boolean {
  const crop = frame.crop_preview;
  const stats = frame.attribution;
  return (crop == null || (record(crop) && integerInRange(crop.width, 1, 320) &&
    integerInRange(crop.height, 1, 320) && isBase64Jpeg(crop.original_jpeg_base64) &&
    isBase64Jpeg(crop.overlay_jpeg_base64))) &&
    (stats === undefined || (record(stats) &&
      ['raw_peak', 'raw_mean', 'original_max_abs', 'flipped_max_abs'].every(key => numberInRange(stats[key], 0, Number.MAX_VALUE)) &&
      ['positive_cell_fraction', 'clip_relative_peak', 'clip_relative_mean'].every(key => numberInRange(stats[key], 0, 1)) &&
      Number.isFinite(stats.original_signed_mean) && Number.isFinite(stats.flipped_signed_mean)));
}

function isExplainResponse(value: unknown): value is ExplainResponse {
  if (!(record(value) && isPredictionEntry(value.predicted) && isPredictionEntry(value.explained) &&
    numberInRange(value.processing_time_ms, 0, Number.MAX_VALUE) && value.device === 'cpu' &&
    integerInRange(value.checkpoint_epoch, 0, Number.MAX_SAFE_INTEGER) &&
    value.normalization === 'clip_wide_post_relu_min_max' && value.colormap === 'inferno' &&
    value.max_overlay_opacity === 0.65 &&
    (value.map_status === 'varied' || value.map_status === 'all_zero' || value.map_status === 'constant') &&
    Array.isArray(value.frames) && value.frames.length === modelProfile.frames &&
    value.frames.every(isExplainedFrame))) return false;
  if (modelVersion === 'v3') return !('model_version' in value);
  return value.model_version === 'v4' && value.checkpoint_epoch === 20 &&
    (value.feature_shape === undefined || (Array.isArray(value.feature_shape) && value.feature_shape.length === 3 &&
      value.feature_shape.every(dimension => integerInRange(dimension, 1, Number.MAX_SAFE_INTEGER)))) &&
    value.predicted.class_index === value.explained.class_index && value.predicted.class_name === value.explained.class_name &&
    value.predicted.score === value.explained.score && value.target === 'mean_original_flip_probability' &&
    value.prediction_precision === 'cpu_fp32' && value.attribution_precision === 'cpu_fp32' &&
    numberInRange(value.attribution_ms, 0, Number.MAX_VALUE) && numberInRange(value.score_max_abs_difference, 0, 1e-5) &&
    value.timestamp_basis === 'zero_based_source_frame_index / nominal_fps' &&
    numberInRange(value.nominal_fps, Number.MIN_VALUE, Number.MAX_VALUE) &&
    Array.isArray(value.gradient_max_abs) && value.gradient_max_abs.length === 2 &&
    value.gradient_max_abs.every(gradient => numberInRange(gradient, Number.MIN_VALUE, Number.MAX_VALUE)) &&
    value.frames.every(frame => {
      if (!record(frame) || !isAttributionPreview(frame) || !integerInRange(frame.retained_index, 0, 14) ||
          !Array.isArray(frame.crop_xyxy) || frame.crop_xyxy.length !== 4) return false;
      const [left, top, right, bottom] = frame.crop_xyxy;
      return integerInRange(left, 0, frame.original_width - 1) &&
        integerInRange(top, 0, frame.original_height - 1) &&
        integerInRange(right, left + 1, frame.original_width) &&
        integerInRange(bottom, top + 1, frame.original_height);
    });
}

export async function explainVideo(videoFile: File, signal: AbortSignal, session: SessionBearer): Promise<ExplainResponse> {
  const body = new FormData();
  body.append('video', videoFile);
  const headers = await authHeaders(session);
  let response: Response;
  try {
    response = await fetch(`${modelApiBase}/explain`, { method: 'POST', headers, body, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError('Could not reach the AI Vision service. Please try again.');
  }

  const data: unknown = await response.json().catch((error: unknown) => {
    if (signal.aborted) throw error;
    return null;
  });
  if (!response.ok) {
    const detail = record(data) && typeof data.detail === 'string' ? data.detail : undefined;
    throw new ApiError(detail || `AI Vision request failed (HTTP ${response.status}).`, response.status);
  }
  if (!isExplainResponse(data)) {
    throw new ApiError('The server returned an invalid AI Vision response. Please try again.');
  }
  return data;
}

/** Fetch health status of the backend API and loaded model. */
export async function fetchHealth(signal: AbortSignal, session: SessionBearer): Promise<ModelHealth> {
  const headers = await authHeaders(session);
  let response: Response;
  try {
    response = await fetch(`${modelApiBase}/health`, { headers, signal, cache: 'no-store' });
  } catch {
    throw new ApiError('Backend health service unreachable.');
  }

  if (!response.ok && response.status !== 503) {
    throw new ApiError(`Health check failed with status ${response.status}`, response.status);
  }

  let health: unknown;
  try {
    health = await response.json();
  } catch {
    throw new ApiError('Invalid backend health response.', response.status);
  }

  if (modelVersion === 'v4' && isV4Health(health, response.ok)) return health;
  if (modelVersion === 'v3' && record(health)) {
    if (response.status === 503 && typeof health.detail === 'string' && /V3 is inactive/i.test(health.detail)) {
      return { model_version: 'v3', status: 'not_ready', model_loaded: false, device: 'unknown' };
    }
    if (typeof health.device === 'string') {
      if (response.ok && health.status === 'healthy' && health.model_loaded === true) {
        return { model_version: 'v3', status: 'healthy', model_loaded: true, device: health.device };
      }
      if (response.status === 503 && health.status === 'not_ready' && health.model_loaded === false) {
        return { model_version: 'v3', status: 'not_ready', model_loaded: false, device: health.device };
      }
    }
  }

  throw new ApiError(`Invalid ${modelLabel} health response.`, response.status);
}

function isV4Health(value: unknown, ok: boolean): value is V4HealthResponse {
  if (!record(value) || value.model_version !== 'v4' || typeof value.grad_cam_available !== 'boolean') return false;
  if (ok) {
    return value.active_model_version === 'v4' && value.status === 'healthy' && value.model_loaded === true &&
      typeof value.device === 'string' && value.device.length > 0 && value.checkpoint_epoch === 20;
  }
  return value.model_loaded === false && value.grad_cam_available === false && value.device === null && value.checkpoint_epoch === null &&
    ((value.active_model_version === 'v3' && value.status === 'inactive') ||
     (value.active_model_version === 'v4' && value.status === 'not_ready'));
}
