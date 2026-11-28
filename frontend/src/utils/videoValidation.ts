import type { ValidationError } from '../types/video';
import { ALLOWED_EXTENSIONS, formatBytes, getFileExtension, MAX_FILE_SIZE_BYTES } from './formatters';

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
      message: `File size (${formatBytes(file.size)}) exceeds the ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MiB limit.`,
    };
  }

  return null;
}
