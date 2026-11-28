import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, ImageOff, LoaderCircle, RotateCcw, ScanLine } from 'lucide-react';
import type { ExplainedFrame, ExplainResponse } from '../../types/explanation';
import { followSampledPlayback, nearestSampleIndex, seekPlayback } from './sampledPlayback';

export type VisionState =
  | { status: 'idle' | 'loading' }
  | { status: 'unavailable' | 'error'; message: string }
  | { status: 'success'; result: ExplainResponse; generation: number };

interface Props {
  state: VisionState;
  unavailableReason?: string;
  videoUrl?: string;
  previewPlayerRef: RefObject<HTMLVideoElement>;
  predictionClass?: string;
  onGenerate: () => void;
}

interface DisplayOptions {
  cropFocus: boolean;
  opacity: number;
}

function FrameImage({ frame, overlay = false, thumbnail = false, display }: {
  frame: ExplainedFrame;
  overlay?: boolean;
  thumbnail?: boolean;
  display?: DisplayOptions;
}) {
  const [failed, setFailed] = useState(false);
  const label = overlay ? 'Grad-CAM overlay' : 'Original frame';
  const crop = display?.cropFocus ? frame.crop_preview : null;
  const width = crop?.width ?? frame.image_width;
  const height = crop?.height ?? frame.image_height;
  const original = crop?.original_jpeg_base64 ?? frame.original_jpeg_base64;
  const blended = crop?.overlay_jpeg_base64 ?? frame.overlay_jpeg_base64;
  if (display?.cropFocus && !crop) {
    return <span className="supporting-text">Crop preview unavailable for this sample.</span>;
  }

  if (failed) {
    return (
      <span className="analyzer-vision__image-fallback" role={thumbnail ? undefined : 'status'}>
        <ImageOff size={thumbnail ? 16 : 20} aria-hidden="true" />
        {!thumbnail && <span>{label} could not be displayed.</span>}
      </span>
    );
  }
  if (overlay && display) {
    return (
      <div className="analyzer-vision__layers" role="img" aria-label={`${label} for source frame ${frame.source_frame_index}`}>
        <img src={`data:image/jpeg;base64,${original}`} alt="" width={width} height={height}
          decoding="async" onError={() => setFailed(true)} />
        <img src={`data:image/jpeg;base64,${blended}`} alt="" width={width} height={height}
          style={{ opacity: display.opacity / 65 }} decoding="async" onError={() => setFailed(true)} />
      </div>
    );
  }
  return (
    <img
      src={`data:image/jpeg;base64,${overlay ? blended : original}`}
      alt={thumbnail ? '' : `${label} for source frame ${frame.source_frame_index}`}
      width={width}
      height={height}
      loading={thumbnail ? 'lazy' : undefined}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

function SampleThumbnails({ frames, selected, onSelect, disabled = false }: {
  frames: ExplainedFrame[];
  selected: number;
  onSelect: (index: number) => void;
  disabled?: boolean;
}) {
  return (
    <ol className="analyzer-vision__thumbnails" aria-label="Sampled frames">
      {frames.map((thumbnail, index) => (
        <li key={thumbnail.sample_index}>
          <button type="button" aria-label={`Sample ${thumbnail.sample_index + 1}, source frame ${thumbnail.source_frame_index}`}
            aria-current={index === selected ? 'true' : undefined}
            disabled={disabled} onClick={() => onSelect(index)}>
            <FrameImage frame={thumbnail} thumbnail />
            <span aria-hidden="true">{thumbnail.sample_index + 1}</span>
            {thumbnail.attribution && <meter className="analyzer-vision__intensity"
              aria-hidden="true" min={0} max={1} value={thumbnail.attribution.clip_relative_peak} />}
          </button>
        </li>
      ))}
    </ol>
  );
}

function AttributionIntensity({ frame }: { frame: ExplainedFrame }) {
  const stats = frame.attribution;
  if (!stats) return null;
  const peak = stats.clip_relative_peak * 100;
  return (
    <p className="supporting-text">
      {stats.raw_peak === 0 ? 'No positive attribution in this sample.'
        : `Clip-relative peak ${peak > 0 && peak < 0.1 ? '<0.1' : peak.toFixed(1)}%, mean ${(stats.clip_relative_mean * 100).toFixed(2)}%.`}
      {stats.raw_peak > 0 && stats.clip_relative_peak > 0 && peak < 5 && ' Positive attribution is weak relative to this clip.'}
    </p>
  );
}

function FrameGallery({ frames, selected, onSelect, display }: {
  frames: ExplainedFrame[];
  selected: number;
  onSelect: (index: number) => void;
  display?: DisplayOptions;
}) {
  const last = frames.length - 1;
  const frame = frames[selected];
  const first = frame.retained_index === undefined ? selected
    : frames.findIndex(item => item.retained_index === frame.retained_index);
  const sample = frame.sample_index + 1;
  const timestamp = frame.estimated_timestamp_s.toFixed(3);

  return (
    <div className="analyzer-vision__gallery">
      <p className="analyzer-vision__position" role="status">
        <strong>Sample {sample} of {frames.length}</strong>
        <span>Source frame {frame.source_frame_index}</span>
        <span>Estimated time {timestamp} s</span>
        {first >= 0 && first !== selected && <span>Same source as sample {first + 1}</span>}
      </p>
      <AttributionIntensity frame={frame} />
      <div className="analyzer-vision__pair" key={`${frame.sample_index}-${display?.cropFocus}`}>
        <figure>
          <div className="analyzer-vision__media"><FrameImage frame={frame} display={display} /></div>
          <figcaption>{display?.cropFocus ? 'Original crop' : 'Original frame'}</figcaption>
        </figure>
        <figure>
          <div className="analyzer-vision__media"><FrameImage frame={frame} overlay display={display} /></div>
          <figcaption>Grad-CAM overlay</figcaption>
        </figure>
      </div>
      <div className="analyzer-vision__navigation">
        <button type="button" className="app-button app-button--secondary"
          disabled={selected === 0} onClick={() => onSelect(Math.max(0, selected - 1))}>
          <ChevronLeft size={17} aria-hidden="true" /> Previous
        </button>
        <label className="analyzer-vision__timeline">
          <span className="sr-only">Sample timeline</span>
          <input type="range" min={0} max={last} step={1} value={selected}
            aria-valuetext={`Sample ${sample} of ${frames.length}, estimated time ${timestamp} seconds`}
            onChange={(event) => onSelect(event.currentTarget.valueAsNumber)} />
        </label>
        <button type="button" className="app-button app-button--secondary"
          disabled={selected === last} onClick={() => onSelect(Math.min(last, selected + 1))}>
          Next <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>
      <SampleThumbnails frames={frames} selected={selected} onSelect={onSelect} />
    </div>
  );
}

function SampledPlayback({ frames, startSample, videoUrl, previewPlayerRef, onUnavailable, onSample, display }: {
  frames: ExplainedFrame[];
  startSample: number;
  videoUrl: string;
  previewPlayerRef: RefObject<HTMLVideoElement>;
  onUnavailable: () => void;
  onSample: (index: number) => void;
  display?: DisplayOptions;
}) {
  const playerRef = useRef<HTMLVideoElement>(null);
  const preferredSample = useRef<number | undefined>(startSample);
  const [selected, setSelected] = useState(startSample);
  const [videoTime, setVideoTime] = useState(0);
  const [canSeek, setCanSeek] = useState(false);
  const frame = frames[selected];

  const seek = (time: number, preferred?: number) => {
    const video = playerRef.current;
    if (video && seekPlayback(video, time)) {
      preferredSample.current = preferred;
      setVideoTime(video.currentTime);
      const index = nearestSampleIndex(frames, video.currentTime, preferred);
      setSelected(index);
      onSample(index);
    }
  };

  useLayoutEffect(() => {
    const video = playerRef.current;
    if (!video) return;
    const preview = previewPlayerRef.current;
    const pausePreview = () => preview?.pause();
    const pausePlayback = () => video.pause();
    const updateTime = () => setVideoTime(video.currentTime);
    const initialize = () => {
      setCanSeek(seekPlayback(video, frames[startSample].estimated_timestamp_s));
      updateTime();
    };
    pausePreview();
    video.addEventListener('play', pausePreview);
    preview?.addEventListener('play', pausePlayback);
    video.addEventListener('loadedmetadata', initialize);
    video.addEventListener('timeupdate', updateTime);
    video.addEventListener('seeked', updateTime);
    initialize();
    const unfollow = followSampledPlayback(video, frames, (index) => {
      if (index !== preferredSample.current) preferredSample.current = undefined;
      setSelected(index);
      onSample(index);
    }, () => preferredSample.current);
    return () => {
      unfollow();
      video.removeEventListener('play', pausePreview);
      preview?.removeEventListener('play', pausePlayback);
      video.removeEventListener('loadedmetadata', initialize);
      video.removeEventListener('timeupdate', updateTime);
      video.removeEventListener('seeked', updateTime);
      video.pause();
    };
  }, [frames, onSample, previewPlayerRef, startSample]);

  return (
    <div className="analyzer-vision__gallery">
      <p className="supporting-text">Use the video controls to play, pause or seek. Select a thumbnail to jump to its estimated time. The nearest sampled Grad-CAM overlay gives approximate alignment.</p>
      <p className="analyzer-vision__position">
        <strong>Video time {videoTime.toFixed(2)} s</strong>
        <strong>Sample {frame.sample_index + 1} of {frames.length}</strong>
        <span>Source frame {frame.source_frame_index}</span>
        <span>Estimated attribution time {frame.estimated_timestamp_s.toFixed(3)} s</span>
      </p>
      <AttributionIntensity frame={frame} />
      <div className="analyzer-vision__pair">
        <figure>
          <div className="analyzer-vision__media">
            <video ref={playerRef} src={videoUrl} aria-label="Original video for AI Vision"
              controls playsInline preload="metadata" onError={onUnavailable} />
          </div>
          <figcaption>Original video</figcaption>
        </figure>
        <figure>
          <div className="analyzer-vision__media">
            <FrameImage key={frame.sample_index} frame={frame} overlay display={display} />
          </div>
          <figcaption>Sampled Grad-CAM overlay</figcaption>
        </figure>
      </div>
      <div className="analyzer-vision__modes">
        <button type="button" className="app-button app-button--secondary" disabled={!canSeek}
          onClick={() => seek(0)}><RotateCcw size={16} aria-hidden="true" /> Restart</button>
      </div>
      <SampleThumbnails frames={frames} selected={selected} disabled={!canSeek}
        onSelect={(index) => seek(frames[index].estimated_timestamp_s, index)} />
    </div>
  );
}

function VisionViewer({ frames, videoUrl, previewPlayerRef }: {
  frames: ExplainedFrame[];
  videoUrl?: string;
  previewPlayerRef: RefObject<HTMLVideoElement>;
}) {
  const [mode, setMode] = useState<'gallery' | 'playback'>('gallery');
  const [unavailable, setUnavailable] = useState(false);
  const [manualSample, setManualSample] = useState(0);
  const [cropFocus, setCropFocus] = useState(false);
  const [opacity, setOpacity] = useState(65);
  const supportsDisplay = frames.some(frame => frame.attribution !== undefined);
  const hasCrop = frames.some(frame => frame.crop_preview);
  const playbackSample = useRef(0);
  const rememberPlaybackSample = useRef((index: number) => { playbackSample.current = index; }).current;
  const showGallery = () => {
    if (mode === 'playback') setManualSample(playbackSample.current);
    setMode('gallery');
  };
  return (
    <>
      <div className="analyzer-vision__modes" role="group" aria-label="AI Vision view">
        <button type="button" className="app-button app-button--secondary" aria-pressed={mode === 'gallery'}
          onClick={showGallery}>Frame gallery</button>
        <button type="button" className="app-button app-button--secondary" aria-pressed={mode === 'playback'}
          disabled={!videoUrl || unavailable} onClick={() => {
            playbackSample.current = manualSample;
            setMode('playback');
          }}>Synced playback</button>
      </div>
      {unavailable && <p className="supporting-text" role="status">This browser could not play the clip. You can still inspect every sampled frame in the gallery.</p>}
      {supportsDisplay && (
        <div className="analyzer-vision__modes" role="group" aria-label="Attribution display">
          {mode === 'gallery' && hasCrop && <>
            <button type="button" className="app-button app-button--secondary" aria-pressed={!cropFocus}
              onClick={() => setCropFocus(false)}>Full frame</button>
            <button type="button" className="app-button app-button--secondary" aria-pressed={cropFocus}
              onClick={() => setCropFocus(true)}>Crop Focus</button>
          </>}
          <label className="analyzer-vision__timeline">
            <span>Overlay opacity {opacity}%</span>
            <input type="range" min={0} max={65} value={opacity}
              onChange={event => setOpacity(event.currentTarget.valueAsNumber)} />
          </label>
        </div>
      )}
      {mode === 'playback' && videoUrl ? (
        <SampledPlayback frames={frames} startSample={manualSample}
          display={supportsDisplay ? { cropFocus: false, opacity } : undefined}
          videoUrl={videoUrl} previewPlayerRef={previewPlayerRef} onSample={rememberPlaybackSample}
          onUnavailable={() => {
            setUnavailable(true);
            showGallery();
          }} />
      ) : <FrameGallery frames={frames} selected={manualSample} onSelect={setManualSample}
        display={supportsDisplay ? { cropFocus, opacity } : undefined} />}
    </>
  );
}

export function AiVisionPanel({ state, videoUrl, previewPlayerRef, predictionClass, onGenerate, unavailableReason }: Props) {
  const loading = state.status === 'loading';
  return (
    <section className="analyzer-vision" aria-labelledby="ai-vision-title">
      <header className="inspection-heading"><h2 id="ai-vision-title" className="section-title">AI Vision</h2>
        <p className="supporting-text">Grad-CAM highlights regions that influenced the score. It cannot assess batting technique.</p></header>
      <div className="analyzer-panel__body analyzer-vision__body">
        <p role="status" className="sr-only">
          {loading ? 'Generating AI Vision for the selected clip.' : state.status === 'success' ? 'AI Vision is ready.' : ''}
        </p>
        {unavailableReason && <p className="supporting-text">{unavailableReason}</p>}
        {!unavailableReason && state.status === 'idle' && !predictionClass && (
          <p className="supporting-text">Analyse a batting clip to unlock AI Vision.</p>
        )}
        {(state.status === 'error' || state.status === 'unavailable') && (
          <div className="analyzer-alert analyzer-vision__alert" role="alert">
            <AlertCircle size={19} aria-hidden="true" />
            <div>
              <p className="font-semibold">{state.status === 'unavailable' ? 'AI Vision unavailable' : 'AI Vision request failed'}</p>
              <p className="supporting-text">{state.message}</p>
            </div>
          </div>
        )}
        {state.status === 'success' && (
          <>
            <p className="vision-target">Explained shot <strong>{state.result.explained.class_name}</strong></p>
            {predictionClass && predictionClass !== state.result.explained.class_name && (
              <p className="analyzer-vision__note">Your earlier prediction was {predictionClass}. This overlay explains {state.result.explained.class_name}.</p>
            )}
            {state.result.map_status !== 'varied' && (
              <p className="supporting-text">The model returned {state.result.map_status === 'all_zero' ? 'zero' : 'constant'} positive attribution across this clip. The overlay has no highlights.</p>
            )}
            <VisionViewer key={state.generation} frames={state.result.frames} videoUrl={videoUrl}
              previewPlayerRef={previewPlayerRef} />
          </>
        )}
        {!unavailableReason && predictionClass && state.status !== 'success' && (
          <button type="button" disabled={loading} onClick={onGenerate}
            className="app-button app-button--secondary analyzer-vision__generate">
            {loading ? (
              <><LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden="true" /> Generating AI Vision…</>
            ) : (
              <><ScanLine size={18} aria-hidden="true" /> {state.status === 'idle' ? 'Generate AI Vision' : 'Retry AI Vision'}</>
            )}
          </button>
        )}
        <details className="quiet-details"><summary>How to read attribution</summary>
          <p>Brighter regions have stronger positive attribution relative to this clip. A highlight cannot establish whether the model used the right visual cue. Sample times are approximate.</p>
        </details>
      </div>
    </section>
  );
}
