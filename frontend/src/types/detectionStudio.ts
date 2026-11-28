export interface StudioImage {
  jpeg_base64: string;
  width: number;
  height: number;
}

export interface StudioDetection {
  xyxy: [number, number, number, number];
  score: number;
}

export interface StudioFrame {
  source_frame_index: number;
  estimated_timestamp_s: number;
  original_width: number;
  original_height: number;
  striker: StudioDetection;
  bat: StudioDetection | null;
  crop_xyxy: [number, number, number, number];
  crop_output_size: [number, number];
  crop_interpolation: 'linear';
  segmentation_available: boolean;
  original: StudioImage | null;
  crop: StudioImage | null;
  segmentation: StudioImage | null;
}

export interface StudioSample {
  sample_index: number;
  retained_index: number;
}

export interface DetectionStudioData {
  timestamp_basis: 'zero_based_source_frame_index / nominal_fps';
  nominal_fps: number;
  encoding_ms: number;
  frames: StudioFrame[];
  samples: StudioSample[];
}
