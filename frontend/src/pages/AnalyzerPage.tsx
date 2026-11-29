import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, LoaderCircle, Play, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { VideoFile, ValidationError } from '../types/video';
import type { ModelHealth, Prediction } from '../types/prediction';
import { modelVersion } from '../modelConfig';
import { VideoUpload, VideoValidationBanner } from '../components/VideoUpload';
import { VideoPreview } from '../components/VideoPreview';
import { PredictionResult } from '../components/PredictionResult';
import { explainVideo, fetchHealth, predictVideo, ApiError } from '../services/api';
import { AiVisionPanel } from '../components/analyzer/AiVisionPanel';
import { DetectionStudio } from '../components/analyzer/DetectionStudio';
import { ShotCommentary } from '../components/analyzer/ShotCommentary';
import { useAuth } from '../auth/AuthContext';
import { PendingGuestSave, SavePrediction } from '../components/analyzer/AnalysisAccountActions';
import type { VisionState } from '../components/analyzer/AiVisionPanel';
import { formatBytes, getFileExtension } from '../utils/formatters';
import { MAX_VIDEO_DURATION_SECONDS, validateVideoFile, VIDEO_RESOLUTION_LIMIT } from '../utils/videoValidation';
import { TechnicalDetails } from '../components/analyzer/TechnicalDetails';
import '../styles/analyzer.css';

type AppState = 'idle' | 'analyzing' | 'success' | 'error';

const reviewTabs = [
  { id: 'overview', label: 'Overview' },
  ...(modelVersion === 'v4' ? [{ id: 'studio', label: 'Detection Studio' }] : []),
  { id: 'vision', label: 'AI Vision' },
  { id: 'technical', label: 'Technical Details' },
];

export function AnalyzerRoute() {
  const { client, user, status } = useAuth();
  const session = React.useCallback(async () => {
    if (!client || !user) throw new Error('Sign in required.');
    return client.inferenceBearer(user.id);
  }, [client, user?.id]);
  if (status === 'loading') return <p role="status">Checking session?</p>;
  if (!user) return <section><h1 className="page-title">Shot Analyzer</h1>
    <Link className="text-link" to="/login?returnTo=%2Fanalyzer">Sign in to analyze a clip</Link></section>;
  return <AuthenticatedAnalyzer key={user.id} session={session} />;
}

function AuthenticatedAnalyzer({ session }: { session: () => Promise<string> }) {
  const [health, setHealth] = useState<ModelHealth | null>(null);
  const [readiness, setReadiness] = useState('Checking service');
  useEffect(() => {
    let disposed = false;
    let request: AbortController | undefined;
    let timeout: number | undefined;
    async function check() {
      if (request) return;
      const controller = new AbortController();
      request = controller;
      timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetchHealth(controller.signal, session);
        if (!disposed) {
          setHealth(response);
          setReadiness(response.model_loaded ? 'Ready for analysis' : 'Analysis unavailable');
        }
      } catch (error) {
        if (!disposed) {
          setHealth(null);
          setReadiness(controller.signal.aborted || (error instanceof ApiError && error.statusCode === undefined)
            ? 'Service offline' : error instanceof ApiError && error.statusCode === 401 ? 'Sign in again to analyze' : 'Service status unavailable');
        }
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
    }
    void check();
    const poll = window.setInterval(check, 15000);
    return () => { disposed = true; window.clearInterval(poll); window.clearTimeout(timeout); request?.abort(); };
  }, [session]);
  return <AnalyzerPage session={session} health={health} readiness={readiness} />;
}

export function AnalyzerPage({ health, readiness, session }: { session: () => Promise<string>; health: ModelHealth | null; readiness: string }) {
  const [selectedVideo, setSelectedVideo] = useState<VideoFile | null>(null);
  const [validationError, setValidationError] = useState<ValidationError | null>(null);
  const [metadataValidation, setMetadataValidation] = useState<ValidationError | 'checking' | null>(null);
  const [appState, setAppState] = useState<AppState>('idle');
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [vision, setVision] = useState<VisionState>({ status: 'idle' });
  const [activeTab, setActiveTab] = useState('overview');
  const [includeStudio, setIncludeStudio] = useState(false);
  const [studioRequested, setStudioRequested] = useState(false);
  const v4VisionAvailable = health?.model_version === 'v4' && health.model_loaded && health.grad_cam_available;
  const visionAvailable = modelVersion === 'v3' ||
    (health?.model_version === 'v4' ? v4VisionAvailable : prediction?.model_version === 'v4' && prediction.grad_cam_available);

  const replaceInputRef = useRef<HTMLInputElement>(null);
  const previewPlayerRef = useRef<HTMLVideoElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const requestGeneration = useRef(0);
  const predictionRequest = useRef<AbortController | null>(null);
  const visionRequest = useRef<AbortController | null>(null);
  const ownedPreviewUrl = useRef<string | null>(null);
  const scrollTimer = useRef<number | undefined>();

  useLayoutEffect(() => () => {
    requestGeneration.current += 1;
    predictionRequest.current?.abort();
    predictionRequest.current = null;
    visionRequest.current?.abort();
    visionRequest.current = null;
    window.clearTimeout(scrollTimer.current);
    if (ownedPreviewUrl.current) {
      URL.revokeObjectURL(ownedPreviewUrl.current);
      ownedPreviewUrl.current = null;
    }
  }, []);

  const invalidatePrediction = () => {
    requestGeneration.current += 1;
    predictionRequest.current?.abort();
    predictionRequest.current = null;
    visionRequest.current?.abort();
    visionRequest.current = null;
    setVision({ status: 'idle' });
    setStudioRequested(false);
    setActiveTab('overview');
    window.clearTimeout(scrollTimer.current);
  };

  const handleVideoSelected = (file: File) => {
    const error = validateVideoFile(file);
    if (error) {
      setValidationError(error);
      return;
    }

    const video: VideoFile = {
      file,
      previewUrl: URL.createObjectURL(file),
      name: file.name,
      sizeFormatted: formatBytes(file.size),
      sizeBytes: file.size,
      extension: getFileExtension(file.name),
    };

    invalidatePrediction();
    if (ownedPreviewUrl.current) {
      URL.revokeObjectURL(ownedPreviewUrl.current);
    }
    ownedPreviewUrl.current = video.previewUrl;
    setSelectedVideo(video);
    setValidationError(null);
    setMetadataValidation('checking');
    setPrediction(null);
    setApiError(null);
    setAppState('idle');
  };

  const handleRemoveVideo = () => {
    invalidatePrediction();
    if (ownedPreviewUrl.current) {
      URL.revokeObjectURL(ownedPreviewUrl.current);
      ownedPreviewUrl.current = null;
    }
    setSelectedVideo(null);
    setValidationError(null);
    setMetadataValidation(null);
    setPrediction(null);
    setApiError(null);
    setAppState('idle');
  };

  const handleReplaceClick = () => {
    replaceInputRef.current?.click();
  };

  const handleReplaceFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (file) handleVideoSelected(file);
    e.currentTarget.value = '';
  };

  const handleAnalyseClick = async () => {
    if (!selectedVideo || metadataValidation || ownedPreviewUrl.current !== selectedVideo.previewUrl ||
        appState === 'analyzing' || predictionRequest.current || visionRequest.current) return;

    const generation = ++requestGeneration.current;
    const isCurrentRequest = () => requestGeneration.current === generation;
    const controller = new AbortController();
    predictionRequest.current = controller;
    const withStudio = modelVersion === 'v4' && includeStudio;

    setAppState('analyzing');
    setStudioRequested(withStudio);
    setApiError(null);
    setPrediction(null);
    setVision({ status: 'idle' });

    try {
      const result = await predictVideo(selectedVideo.file, controller.signal, withStudio, session);
      if (!isCurrentRequest() || controller.signal.aborted) return;

      setPrediction(result);
      setAppState('success');

      // Only bring an offscreen result up on a stacked layout.
      scrollTimer.current = window.setTimeout(() => {
        if (!isCurrentRequest() || !resultsRef.current || resultsRef.current.getBoundingClientRect().top < window.innerHeight ||
            !window.matchMedia('(max-width: 53.99rem)').matches) return;
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        resultsRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      }, 100);
    } catch (err) {
      if (!isCurrentRequest()) return;

      setAppState('error');
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else if (err instanceof Error) {
        setApiError(err.message);
      } else {
        setApiError('An unexpected error occurred during prediction.');
      }
    } finally {
      if (isCurrentRequest()) {
        predictionRequest.current = null;
      }
    }
  };

  const handleGenerateVision = async () => {
    if (!visionAvailable || !selectedVideo || ownedPreviewUrl.current !== selectedVideo.previewUrl ||
        appState !== 'success' || !prediction || predictionRequest.current || visionRequest.current) return;

    const controller = new AbortController();
    const generation = requestGeneration.current;
    const isCurrent = () => requestGeneration.current === generation && visionRequest.current === controller;
    visionRequest.current = controller;
    setVision({ status: 'loading' });
    try {
      const result = await explainVideo(selectedVideo.file, controller.signal, session);
      if (isCurrent()) setVision({ status: 'success', result, generation });
    } catch (error) {
      if (!isCurrent() || controller.signal.aborted) return;
      if (error instanceof ApiError && error.statusCode === 503) {
        const message = /busy/i.test(error.message)
          ? 'The model is busy with another video. Wait a moment, then retry AI Vision.'
          : /SHOTSUTRA_DEVICE=cpu|requires a (loaded )?CPU/i.test(error.message)
            ? 'AI Vision is available when the analysis service is running on CPU.'
            : error.message;
        setVision({ status: 'unavailable', message });
      } else {
        setVision({ status: 'error', message: error instanceof ApiError ? error.message : 'Could not generate AI Vision. Please try again.' });
      }
    } finally {
      if (isCurrent()) visionRequest.current = null;
    }
  };

  const analyzing = appState === 'analyzing';
  const hasResult = appState === 'success' && prediction !== null;

  const panelProps = (id: string) => ({
    id: `review-panel-${id}`, role: 'tabpanel', 'aria-labelledby': `review-tab-${id}`,
    tabIndex: 0, hidden: activeTab !== id, className: 'review-panel',
  });

  return <div className="analyzer-page">

    <input ref={replaceInputRef} type="file" accept=".mp4,.avi,video/mp4,video/x-msvideo,video/avi" hidden onChange={handleReplaceFileChange} />
    <header className="analyzer-heading">
      <div><h1 className="page-title">Shot Analyzer</h1><p className="supporting-text">Review a batting clip, from the first frame to the predicted shot.</p></div>
      <span className="service-state" data-ready={health?.model_loaded} role="status">{readiness}</span>
    </header>
    {health?.status === 'inactive' && <p role="status" className="service-notice">This Analyzer needs the {modelVersion.toUpperCase()} service. The connected service is running {health.active_model_version.toUpperCase()}.</p>}
    {!selectedVideo && <PendingGuestSave />}
    <div className="analyzer-workspace" data-has-video={Boolean(selectedVideo)}>
      <section className="clip-desk" aria-labelledby="analyzer-video-title">
        <div className="desk-label"><h2 id="analyzer-video-title">Batting clip</h2>{selectedVideo && <span>Source video</span>}</div>
        {!selectedVideo ? <VideoUpload onVideoSelected={handleVideoSelected} error={validationError} /> : <>
          <VideoPreview key={selectedVideo.previewUrl} video={selectedVideo} playerRef={previewPlayerRef}
            onReplace={handleReplaceClick} onRemove={handleRemoveVideo} onValidation={setMetadataValidation} />
          <VideoValidationBanner error={validationError ?? (metadataValidation === 'checking' ? null : metadataValidation)} />
          <div className="clip-controls">
            {modelVersion === 'v4' && <label className="detection-studio__opt-in">
              <input type="checkbox" checked={includeStudio} disabled={analyzing} onChange={e => setIncludeStudio(e.currentTarget.checked)} />
              Include Detection Studio
            </label>}
            <button type="button" className={`app-button ${hasResult ? 'app-button--secondary' : 'app-button--primary'} analyzer-submit`}
              disabled={Boolean(metadataValidation) || analyzing || vision.status === 'loading'} onClick={handleAnalyseClick}>
              {metadataValidation === 'checking' ? 'Checking video…'
                : analyzing ? <><LoaderCircle size={16} className="motion-safe:animate-spin" /> Analysing clip…</>
                : hasResult ? <><RefreshCw size={16} /> Re-analyse video</>
                : appState === 'error' ? 'Retry analysis' : <><Play size={16} /> Analyse shot</>}
            </button>
          </div>
          {apiError && <div className="analyzer-alert" role="alert"><AlertCircle size={18} /><div><strong>Analysis request failed</strong><p>{apiError}</p></div></div>}
        </>}
      </section>
      <div className="analyzer-output" ref={resultsRef}>
        {!selectedVideo ? <aside className="clip-brief">
          <p className="overline">Clip preparation</p><h2>Before you upload</h2>
          <p>Choose one shot with the batter and bat clearly in view. Include the approach and follow-through.</p>
          <dl className="record-list"><div><dt>Maximum duration</dt><dd>{MAX_VIDEO_DURATION_SECONDS} seconds</dd></div><div><dt>Maximum resolution</dt><dd>{VIDEO_RESOLUTION_LIMIT} (either orientation)</dd></div></dl>
          <Link className="text-link" to="/shot-library">Browse the shot guides</Link>
        </aside> : <section className="prediction-desk" aria-label="Prediction">
          <div className="desk-label"><h2>Prediction</h2><span>{hasResult ? 'Complete' : analyzing ? 'Processing' : 'Awaiting result'}</span></div>
          <p role="status" className="sr-only">{analyzing ? 'Analysing the selected clip.' : hasResult ? 'Analysis complete.' : ''}</p>
          {hasResult ? <PredictionResult result={prediction} actions={<SavePrediction key={requestGeneration.current} result={prediction} />} /> :
            <div className="analyzer-result-state" aria-busy={analyzing}>
              <div className="waiting-lines" aria-hidden="true"><i /><i /><i /><i /><i /></div>
              <h3>{analyzing ? 'Reading the shot…' : appState === 'error' ? 'Prediction unavailable' : 'Ready to analyse'}</h3>
              <p>{analyzing ? 'The service is comparing sampled frames with the shot classes.'
                : appState === 'error' ? 'Retry with this clip or choose another.' : 'Choose Analyse shot to see the model’s ranking for this clip.'}</p>
            </div>}
        </section>}
      </div>
    </div>

    {selectedVideo && <div className="review-workspace">
      <div className="review-tabs" role="tablist" aria-label="Analysis sections">
        {reviewTabs.map(({ id, label }, index) => <button key={id} id={`review-tab-${id}`} type="button" role="tab"
          aria-controls={`review-panel-${id}`} aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1}
          onClick={() => setActiveTab(id)} onKeyDown={event => {
            let next = index;
            if (event.key === 'ArrowRight') next = (index + 1) % reviewTabs.length;
            else if (event.key === 'ArrowLeft') next = (index - 1 + reviewTabs.length) % reviewTabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = reviewTabs.length - 1;
            else return;
            event.preventDefault();
            setActiveTab(reviewTabs[next].id);
            document.getElementById(`review-tab-${reviewTabs[next].id}`)?.focus();
          }}>{label}</button>)}
      </div>
      <div {...panelProps('overview')}>{hasResult ? <ShotCommentary result={prediction} /> :
        <p className="supporting-text">{analyzing ? 'Shot commentary will appear when analysis finishes.' : 'After analysis, review the commentary and open the matching shot guide here.'}</p>}</div>
      {modelVersion === 'v4' && <div {...panelProps('studio')}><DetectionStudio key={requestGeneration.current}
        data={prediction?.model_version === 'v4' ? prediction.detection_studio : null}
        loading={studioRequested && analyzing} error={prediction?.model_version === 'v4' ? prediction.detection_studio_error :
          studioRequested && appState === 'error' ? 'A successful prediction is needed to open the gallery.' : null} /></div>}
      <div {...panelProps('vision')}><AiVisionPanel state={vision} videoUrl={selectedVideo.previewUrl} previewPlayerRef={previewPlayerRef}
        predictionClass={hasResult ? prediction.top_class : undefined} onGenerate={handleGenerateVision}
        unavailableReason={visionAvailable ? undefined : 'AI Vision is available with the V4 CPU service.'} /></div>
      <div {...panelProps('technical')}><TechnicalDetails result={prediction} health={health} vision={vision} /></div>
    </div>}
  </div>;
}
