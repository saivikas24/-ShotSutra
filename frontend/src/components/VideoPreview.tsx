import { useState, type Ref, type SyntheticEvent } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import type { ValidationError, VideoFile } from '../types/video';
import { formatDuration } from '../utils/formatters';
import { validateVideoMetadata } from '../utils/videoValidation';

interface VideoPreviewProps {
  video: VideoFile;
  playerRef?: Ref<HTMLVideoElement>;
  onRemove: () => void;
  onReplace: () => void;
  onValidation: (error: ValidationError | null) => void;
}

export function VideoPreview({ video, playerRef, onRemove, onReplace, onValidation }: VideoPreviewProps) {
  const [metadata, setMetadata] = useState<{ duration: number; width: number; height: number } | null>(null);
  const [hasPlaybackError, setHasPlaybackError] = useState(false);

  const handleLoadedMetadata = ({ currentTarget }: SyntheticEvent<HTMLVideoElement>) => {
    const details = { duration: currentTarget.duration, width: currentTarget.videoWidth, height: currentTarget.videoHeight };
    setMetadata(details);
    onValidation(validateVideoMetadata(details));
  };

  return (
    <div className="analyzer-preview">
      {hasPlaybackError ? (
        <div className="analyzer-preview__fallback" role="status">
          <AlertTriangle size={24} aria-hidden="true" />
          <h3>Browser preview unavailable</h3>
          <p className="supporting-text">This browser could not play the clip. You can still try analysis, and the server will check whether it can decode the video.</p>
        </div>
      ) : (
        <div className="analyzer-preview__screen">
          <video
            ref={playerRef}
            src={video.previewUrl}
            aria-label={`Preview of ${video.name}`}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={handleLoadedMetadata}
            onError={() => {
              setHasPlaybackError(true);
              if (!metadata) onValidation(null);
            }}
          />
        </div>
      )}

      <div className="analyzer-preview__details">
        <div className="clip-file"><h3>{video.name}</h3>
        <dl className="analyzer-preview__metadata">
          <div><dt className="sr-only">Format</dt><dd>{video.extension.toUpperCase()}</dd></div>
          <div><dt className="sr-only">File size</dt><dd>{video.sizeFormatted}</dd></div>
          {metadata && Number.isFinite(metadata.duration) && (
            <div><dt className="sr-only">Duration</dt><dd>{formatDuration(metadata.duration)}</dd></div>
          )}
          {metadata && metadata.width > 0 && metadata.height > 0 && (
            <div><dt className="sr-only">Resolution</dt><dd>{metadata.width} × {metadata.height}</dd></div>
          )}
        </dl></div>
        <div className="analyzer-preview__actions">
          <button type="button" className="app-button app-button--secondary" onClick={onReplace}>
            <RefreshCw size={16} aria-hidden="true" /> Replace
          </button>
          <button type="button" className="app-button analyzer-remove" onClick={onRemove}>
            <X size={16} aria-hidden="true" /> Remove
          </button>
        </div>
      </div>
    </div>
  );
}
