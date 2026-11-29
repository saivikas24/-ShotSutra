import type { ValidationError } from '../types/video';
import { ALLOWED_EXTENSIONS, getFileExtension, MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_MB } from './formatters';

export const MAX_VIDEO_DURATION_SECONDS = 20;
const VIDEO_DURATION_TOLERANCE_SECONDS = 0.001;
const MAX_VIDEO_LONG_SIDE = 1920;
const MAX_VIDEO_SHORT_SIDE = 1080;
const MAX_VIDEO_PIXELS = 2_073_600;
export const VIDEO_RESOLUTION_LIMIT = `${MAX_VIDEO_LONG_SIDE} × ${MAX_VIDEO_SHORT_SIDE}`;

export function validVideoDimensions(width: unknown, height: unknown): boolean {
  return typeof width === 'number' && typeof height === 'number' &&
    Number.isInteger(width) && Number.isInteger(height) && Math.min(width, height) >= 1 &&
    Math.max(width, height) <= MAX_VIDEO_LONG_SIDE && Math.min(width, height) <= MAX_VIDEO_SHORT_SIDE &&
    width * height <= MAX_VIDEO_PIXELS;
}

export function validateVideoMetadata({ duration, width, height }: {
  duration: number;
  width: number;
  height: number;
}): ValidationError | null {
  if (Number.isFinite(duration) && duration > MAX_VIDEO_DURATION_SECONDS + VIDEO_DURATION_TOLERANCE_SECONDS) {
    return { type: 'DURATION', message: `Video duration exceeds ${MAX_VIDEO_DURATION_SECONDS} seconds. Trim the clip and try again.` };
  }
  if (!validVideoDimensions(width, height)) {
    return { type: 'RESOLUTION', message: `Choose a video up to ${VIDEO_RESOLUTION_LIMIT} pixels in either orientation.` };
  }
  return null;
}

export function validateVideoFile(file: File): ValidationError | null {
  const extension = getFileExtension(file.name);
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return {
      type: 'FORMAT',
      message: 'Unsupported file extension. Choose an MP4 or AVI video.',
    };
  }

  if (file.size === 0) {
    return { type: 'CORRUPT', message: 'The selected file is empty (0 bytes). Choose a non-empty video.' };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      type: 'SIZE',
      message: `File size exceeds the ${MAX_FILE_SIZE_MB} MB limit.`,
    };
  }

  return null;
}
