/**
 * TypeScript interfaces matching backend response schemas.
 */

import type { DetectionStudioData } from './detectionStudio';

export interface PredictionEntry {
  class_name: string;
  class_index: number;
  score: number;
}

export type ModelVersion = 'v3' | 'v4';

export interface PredictResponse {
  top_class: string;
  top_score: number;
  top5: PredictionEntry[];
  processing_time_ms: number;
  device: string;
  checkpoint_epoch: number;
}

export interface V4PredictResponse extends PredictResponse {
  model_version: 'v4';
  checkpoint_epoch: 20;
  all_scores: PredictionEntry[];
  precision: 'cpu_fp32' | 'cuda_fp16_autocast';
  tta_method: 'original_horizontal_flip_probability_mean';
  sampled_frame_count: number;
  valid_frame_count: number;
  input_frame_count: 15;
  preprocessing_ms: number;
  classification_ms: number;
  grad_cam_available: boolean;
  detection_studio?: DetectionStudioData | null;
  detection_studio_error?: string | null;
}

export type Prediction = (PredictResponse & { model_version: 'v3' }) | V4PredictResponse;

export interface HealthResponse {
  status: 'healthy' | 'not_ready';
  model_loaded: boolean;
  device: string;
}

export interface V4HealthResponse {
  model_version: 'v4';
  active_model_version: ModelVersion;
  status: 'healthy' | 'not_ready' | 'inactive';
  model_loaded: boolean;
  device: string | null;
  checkpoint_epoch: 20 | null;
  grad_cam_available: boolean;
}

export type ModelHealth = (HealthResponse & { model_version: 'v3' }) | V4HealthResponse;

export interface ClassesResponse {
  classes: string[];
  count: number;
}
