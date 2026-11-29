/**
 * Type definitions for video upload and validation states.
 */

export interface VideoFile {
  file: File;
  previewUrl: string;
  name: string;
  sizeFormatted: string;
  sizeBytes: number;
  extension: 'mp4' | 'avi' | string;
}

export interface ValidationError {
  type: 'FORMAT' | 'SIZE' | 'CORRUPT' | 'DURATION' | 'RESOLUTION';
  message: string;
}
