import { Link } from 'react-router';
import { modelLabel, modelProfile } from '../../modelConfig';
import type { ModelHealth, Prediction } from '../../types/prediction';
import type { VisionState } from './AiVisionPanel';

const ms = (value: number) => `${value.toFixed(1)} ms`;

export function TechnicalDetails({ result, health, vision }: {
  result: Prediction | null; health: ModelHealth | null; vision: VisionState;
}) {
  const v4 = result?.model_version === 'v4' ? result : null;
  const explain = vision.status === 'success' ? vision.result : null;
  const epoch = result?.checkpoint_epoch ?? (health?.model_version === 'v4' ? health.checkpoint_epoch : null);
  const device = result?.device ?? (health?.model_loaded ? health.device : null);
  return <section className="technical-details">
    <div className="section-heading"><h2 className="section-title">Technical details</h2><Link className="text-link" to="/technology">Model methodology</Link></div>
    <div className="diagnostics-columns">
      <div><h3>Classifier</h3><dl className="record-list">
        <div><dt>Architecture</dt><dd>{modelProfile.architecture}</dd></div>
        <div><dt>Model</dt><dd>{modelLabel}{epoch != null && ` · Epoch ${epoch}`}</dd></div>
        <div><dt>Sequence</dt><dd>{modelProfile.frames} frames</dd></div>
        {device && <div><dt>Device</dt><dd>{device.toUpperCase()}</dd></div>}
        {v4 && <>
          <div><dt>Precision</dt><dd>{v4.precision === 'cpu_fp32' ? 'FP32' : 'FP16 autocast'}</dd></div>
          <div><dt>Test-time augmentation</dt><dd>Mean score of original and horizontal flip</dd></div>
        </>}
      </dl></div>
      <div><h3>Run timings</h3>{result ? <dl className="record-list">
        <div><dt>Server processing</dt><dd>{ms(result.processing_time_ms)}</dd></div>
        {v4 && <>
          <div><dt>Preprocessing</dt><dd>{ms(v4.preprocessing_ms)}</dd></div>
          <div><dt>Classification with augmentation</dt><dd>{ms(v4.classification_ms)}</dd></div>
          {v4.detection_studio && <div><dt>Detection image encoding</dt><dd>{ms(v4.detection_studio.encoding_ms)}</dd></div>}
        </>}
        {explain && <div><dt>AI Vision processing</dt><dd>{ms(explain.processing_time_ms)}</dd></div>}
        {explain?.model_version === 'v4' && <>
          <div><dt>Attribution</dt><dd>{ms(explain.attribution_ms)} · CPU FP32</dd></div>
          {explain.feature_shape && <div><dt>Native attribution map</dt><dd>{explain.feature_shape.slice(1).join(' × ')}</dd></div>}
        </>}
      </dl> : <p className="supporting-text">Timings appear after analysis.</p>}</div>
    </div>
  </section>;
}