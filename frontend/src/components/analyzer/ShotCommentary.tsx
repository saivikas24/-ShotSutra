import { Link } from 'react-router';
import { publicRoutes } from '../../routes/publicRoutes';
import type { Prediction } from '../../types/prediction';
import { buildShotCommentary } from '../../utils/shotCommentary';
import { getYouTubeTutorialLinks } from '../../utils/youtube';

export function ShotCommentary({ result }: { result: Prediction }) {
  const commentary = buildShotCommentary(result);
  if (!commentary) return null;
  const { shot, shotName, interpretation, margin, crops, alternatives } = commentary;
  const tutorial = shot?.tutorial ? getYouTubeTutorialLinks(shot.tutorial) : null;
  const cropNote = crops && crops.omitted > 0
    ? `${crops.omitted} requested ${crops.omitted === 1 ? 'frame did' : 'frames did'} not contribute a usable crop.`
    : null;
  return <section className="overview-layout" aria-labelledby="shot-commentary-title">
    <div className="overview-commentary">
      <h2 id="shot-commentary-title" className="section-title">Shot commentary</h2>
      <h3>{interpretation.label}</h3>
      {result.model_version === 'v3' && <p className="result-caption">V3 top shot · {shotName}</p>}
      <p className="supporting-text">{interpretation.guidance}</p>
      {margin !== null && alternatives[0] && <p className="commentary-margin">{shotName} leads {alternatives[0].class_name} by {(margin * 100).toFixed(1)} percentage points.</p>}
      <dl className="run-summary">
        {crops && <div><dt>Crop coverage</dt><dd>{crops.valid}<small> / {crops.requested}</small><span>usable frames</span></dd></div>}
        {Number.isFinite(result.processing_time_ms) && <div><dt>Processing time</dt><dd>{(result.processing_time_ms / 1000).toFixed(2)}<small> s</small></dd></div>}
      </dl>
      {cropNote && <p className="score-note">{cropNote}</p>}
    </div>
    <div className="overview-guide">
      {shot ? <>
        <p className="overline">From the shot guide</p><h3>{shot.name}</h3>
        <p>{shot.description}</p><p className="coaching-cue">{shot.coachingTip}</p>
        <details className="quiet-details"><summary>Common mistakes to review</summary><ul>
          {shot.mistakes.map(mistake => <li key={mistake}>{mistake}</li>)}
        </ul></details>
        <div className="guide-links"><Link className="text-link" to={`${publicRoutes.library.path}/${shot.slug}`}>Read shot guide</Link>
          {tutorial && <a className="text-link" href={tutorial.watch} target="_blank" rel="noopener noreferrer">Watch tutorial on YouTube</a>}</div>
      </> : <p className="supporting-text">A Shot Library guide is unavailable for this label.</p>}
    </div>
  </section>;
}
