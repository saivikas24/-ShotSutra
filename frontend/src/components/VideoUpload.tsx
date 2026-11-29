import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { AlertCircle, Upload } from 'lucide-react';
import type { ValidationError } from '../types/video';
import { ALLOWED_EXTENSIONS, MAX_FILE_SIZE_MB } from '../utils/formatters';
import { MAX_VIDEO_DURATION_SECONDS } from '../utils/videoValidation';

interface VideoUploadProps {
  onVideoSelected: (file: File) => void;
  error: ValidationError | null;
}

export function VideoUpload({ onVideoSelected, error }: VideoUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) onVideoSelected(file);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (file) onVideoSelected(file);
    event.currentTarget.value = '';
  };

  return (
    <>
      <div
        className="analyzer-dropzone"
        data-dragging={isDragging}
        data-invalid={Boolean(error)}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="crease-drawing" aria-hidden="true"><i /><i /><i /></div>
        <h3>{isDragging ? 'Drop your clip here' : 'Drop your batting clip here'}</h3>
        <p id="analyzer-upload-limits" className="supporting-text">
          {ALLOWED_EXTENSIONS.map((extension) => extension.toUpperCase()).join(' or ')} · Up to {MAX_FILE_SIZE_MB} MB and {MAX_VIDEO_DURATION_SECONDS} seconds
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".mp4,.avi,video/mp4,video/x-msvideo,video/avi"
          hidden
          onChange={handleFileInputChange}
        />
        <button type="button" className="app-button app-button--primary" aria-describedby="analyzer-upload-limits" onClick={() => fileInputRef.current?.click()}>
          <Upload size={17} aria-hidden="true" /> Choose video
        </button>
      </div>
      <VideoValidationBanner error={error} />
    </>
  );
}

export function VideoValidationBanner({ error }: { error: ValidationError | null }) {
  if (!error) return null;

  return (
    <div role="alert" className="analyzer-alert">
      <AlertCircle size={19} aria-hidden="true" />
      <div><p className="font-semibold">Check your video</p><p className="supporting-text">{error.message}</p></div>
    </div>
  );
}
