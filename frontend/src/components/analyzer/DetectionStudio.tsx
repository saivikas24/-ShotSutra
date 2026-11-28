import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { DetectionStudioData, StudioDetection, StudioFrame } from '../../types/detectionStudio';

const views = ['Original', 'Detection', 'Crop', 'Segmentation'] as const;
type View = typeof views[number];

const imageUrl = (jpeg: string) => `data:image/jpeg;base64,${jpeg}`;
const score = (detection: StudioDetection) => `${(100 * detection.score).toFixed(1)}%`;

function FrameViewer({ frame, view }: { frame: StudioFrame; view: View }) {
  const [failed, setFailed] = useState(false);
  const image = view === 'Crop' || (view === 'Segmentation' && !frame.segmentation_available)
    ? frame.crop : view === 'Segmentation' ? frame.segmentation : frame.original;
  if (!image || failed) return <p className="supporting-text">This image is unavailable. Other views and samples may still be available.</p>;

  return (
    <div className="detection-studio__image">
      <img src={imageUrl(image.jpeg_base64)} alt={`${view} view of source frame ${frame.source_frame_index}`}
        width={image.width} height={image.height} onError={() => setFailed(true)} />
      {view === 'Detection' && (
        <svg aria-hidden="true" viewBox={`0 0 ${frame.original_width} ${frame.original_height}`} preserveAspectRatio="none">
          {([['striker', frame.striker], ['bat', frame.bat]] as const).map(([name, detection]) => {
            if (!detection) return null;
            const [left, top, right, bottom] = detection.xyxy;
            return <rect key={name} className={`detection-studio__box--${name}`} x={left} y={top}
              width={Math.max(0, right - left)} height={Math.max(0, bottom - top)} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
      )}
    </div>
  );
}

function Gallery({ data }: { data: DetectionStudioData }) {
  const [index, setIndex] = useState(0);
  const [view, setView] = useState<View>('Original');
  const sample = data.samples[index];
  const frame = data.frames[sample.retained_index];
  const firstSample = data.samples.findIndex(item => item.retained_index === sample.retained_index);

  return (
    <>
      <div role="group" aria-label="Frame view" className="detection-studio__controls">
        {views.map(option => (
          <button key={option} type="button" className="app-button app-button--secondary"
            aria-pressed={view === option} onClick={() => setView(option)}>{option}</button>
        ))}
      </div>
      <div className="inspection-layout"><div className="detection-studio__viewer">
        <FrameViewer key={`${sample.retained_index}-${view}`} frame={frame} view={view} />
      </div>
      <aside className="frame-inspector"><h3>Frame inspection</h3>
      {view === 'Segmentation' && !frame.segmentation_available && (
        <p className="supporting-text">No masks were returned for this frame. The crop was used unchanged as classifier input.</p>
      )}
      <p role="status" className="supporting-text">
        Sample {index + 1} of {data.samples.length} · source frame {frame.source_frame_index} · {frame.estimated_timestamp_s.toFixed(3)} s estimated
        {firstSample !== index && ` · repeats sample ${firstSample + 1}`}
      </p>
      <dl className="record-list">
        <div><dt className="detection-studio__striker">Striker score</dt><dd>{score(frame.striker)}</dd></div>
        <div><dt className="detection-studio__bat">Bat score</dt><dd>{frame.bat ? score(frame.bat) : 'Not detected'}</dd></div>
        <div><dt>Source dimensions</dt><dd>{frame.original_width} × {frame.original_height} px</dd></div>
        <div><dt>Crop bounds (L, T, R, B)</dt><dd>{frame.crop_xyxy.join(', ')} px</dd></div>
        <div><dt>Crop output</dt><dd>{frame.crop_output_size.join(' × ')} px, {frame.crop_interpolation} resize</dd></div>
        <div><dt>Masks</dt><dd>{frame.segmentation_available ? 'Available' : 'None returned'}</dd></div>
      </dl>
      </aside></div>
      <div className="detection-studio__controls">
        <button type="button" className="app-button app-button--secondary" disabled={index === 0}
          onClick={() => setIndex(index - 1)}><ChevronLeft size={18} aria-hidden="true" /> Previous</button>
        <label className="detection-studio__slider">
          <span className="sr-only">Classifier sample</span>
          <input type="range" min={1} max={data.samples.length} value={index + 1}
            aria-valuetext={`Sample ${index + 1} of ${data.samples.length}`}
            onChange={event => setIndex(event.currentTarget.valueAsNumber - 1)} />
        </label>
        <button type="button" className="app-button app-button--secondary" disabled={index === data.samples.length - 1}
          onClick={() => setIndex(index + 1)}>Next <ChevronRight size={18} aria-hidden="true" /></button>
      </div>
      <div className="detection-studio__thumbs" role="group" aria-label="Sample thumbnails">
        {data.samples.map(({ sample_index, retained_index }) => {
          const crop = data.frames[retained_index].crop;
          return (
            <button key={sample_index} type="button" aria-label={`Sample ${sample_index + 1}`}
              aria-pressed={sample_index === index} onClick={() => setIndex(sample_index)}>
              {crop && (
                <img src={imageUrl(crop.jpeg_base64)} alt="" loading="lazy"
                  onError={event => { event.currentTarget.hidden = true; }} />
              )}
              <span>{sample_index + 1}</span>
            </button>
          );
        })}
      </div>
      <p className="supporting-text text-sm">Time is estimated from the zero-based frame index and nominal frame rate ({data.nominal_fps.toFixed(2)} fps).</p>
    </>
  );
}

export function DetectionStudio({ data, loading, error }: {
  data?: DetectionStudioData | null;
  loading: boolean;
  error?: string | null;
}) {
  return (
    <section className="detection-studio" aria-labelledby="detection-studio-title">
      <header className="inspection-heading"><h2 id="detection-studio-title" className="section-title">Detection Studio</h2>
        <p className="supporting-text">Inspect the source frames and the batter crops used for this prediction.</p></header>
      <div className="analyzer-panel__body detection-studio__body">
        {loading ? <p role="status">Preparing Detection Studio…</p>
          : error ? <p role="alert">{error}</p>
          : data ? <Gallery data={data} />
          : <p className="supporting-text">Select “Include Detection Studio” before analysing a clip to open the gallery.</p>}
      </div>
    </section>
  );
}
