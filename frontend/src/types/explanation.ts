import type { PredictionEntry } from './prediction';

export interface AttributionPreview {
  width: number;
  height: number;
  original_jpeg_base64: string;
  overlay_jpeg_base64: string;
}

export interface FrameAttribution {
  raw_peak: number;
  raw_mean: number;
  positive_cell_fraction: number;
  clip_relative_peak: number;
  clip_relative_mean: number;
  original_signed_mean: number;
  flipped_signed_mean: number;
  original_max_abs: number;
  flipped_max_abs: number;
}

export interface ExplainedFrame {
  sample_index: number;
  source_frame_index: number;
  estimated_timestamp_s: number;
  original_width: number;
  original_height: number;
  image_width: number;
  image_height: number;
  original_jpeg_base64: string;
  overlay_jpeg_base64: string;
  retained_index?: number;
  crop_preview?: AttributionPreview | null;
  attribution?: FrameAttribution;
}

interface ExplainFields {
  predicted: PredictionEntry;
  explained: PredictionEntry;
  processing_time_ms: number;
  device: 'cpu';
  checkpoint_epoch: number;
  normalization: 'clip_wide_post_relu_min_max';
  map_status: 'varied' | 'all_zero' | 'constant';
  colormap: 'inferno';
  max_overlay_opacity: 0.65;
}

export interface V4ExplainedFrame extends ExplainedFrame {
  retained_index: number;
  crop_xyxy: [number, number, number, number];
}

export type ExplainResponse = ExplainFields & (
  { model_version?: never; frames: ExplainedFrame[] } |
  {
    model_version: 'v4';
    checkpoint_epoch: 20;
    frames: V4ExplainedFrame[];
    attribution_ms: number;
    prediction_precision: 'cpu_fp32';
    attribution_precision: 'cpu_fp32';
    target: 'mean_original_flip_probability';
    nominal_fps: number;
    timestamp_basis: 'zero_based_source_frame_index / nominal_fps';
    gradient_max_abs: [number, number];
    score_max_abs_difference: number;
    feature_shape?: [number, number, number];
  }
);
