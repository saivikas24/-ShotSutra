import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';
import { analysisMetadata, shotNames, type AnalysisMetadata } from '../../auth/accountData';
import { authRoutes, signInPath } from '../../auth/authRoutes';
import type { Prediction } from '../../types/prediction';

const analyzerLogin = signInPath('/analyzer');
const promptKey = 'shotsutra-guest-offer';
const draftKey = 'shotsutra-pending-analysis';
let shown = false;
let pendingGuest: { metadata: AnalysisMetadata; expires: number } | undefined;

export function readPendingAnalysis(raw: string | null, now = Date.now()): AnalysisMetadata | null {
  try {
    const draft = JSON.parse(raw ?? 'null');
    const m = draft?.metadata;
    if (!m || !Number.isFinite(draft.expires) || draft.expires <= now || draft.expires > now + 600_000 ||
        !['v3', 'v4'].includes(m.model_version) ||
        !Number.isInteger(m.checkpoint_epoch) || m.checkpoint_epoch < 0 || m.checkpoint_epoch > 32767 ||
        !shotNames.includes(m.predicted_shot) || !Number.isFinite(m.model_score) ||
        m.model_score < 0 || m.model_score > 1) return null;
    return analysisMetadata({
      model_version: m.model_version, checkpoint_epoch: m.checkpoint_epoch,
      top_class: m.predicted_shot, top_score: m.model_score,
      sampled_frame_count: m.requested_frame_count, valid_frame_count: m.valid_crop_count,
    } as Prediction);
  } catch {
    return null;
  }
}

export function shouldOfferGuestPrompt(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  if (storage.getItem(promptKey)) return false;
  storage.setItem(promptKey, '1');
  return true;
}

export function GuestAnalysisOffer() {
  const { status, user } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element || status !== 'ready' || user || shown) return;
    let focused: Element | null = null;
    const timer = window.setTimeout(() => {
      let offer = true;
      try { offer = shouldOfferGuestPrompt(window.sessionStorage); } catch { /* Use the in-memory guard. */ }
      shown = true;
      if (offer) {
        focused = document.activeElement;
        element.showModal();
      }
    }, 0);
    const restore = () => {
      if (focused instanceof HTMLElement && focused.isConnected && focused !== document.body) focused.focus();
      else document.getElementById('main-content')?.focus();
    };
    element.addEventListener('close', restore);
    return () => {
      window.clearTimeout(timer);
      element.removeEventListener('close', restore);
      if (element.open) element.close();
    };
  }, [status, user?.id]);
  return <dialog ref={dialog} aria-labelledby={title}
    className="surface-panel w-[min(92vw,28rem)] space-y-4 p-6 text-[var(--color-text)] backdrop:bg-black/70">
    <h2 id={title} className="text-xl font-semibold">Analyse your shot</h2>
    <p className="supporting-text">Sign in to save results to your history, or continue straight to the Analyzer as a guest.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="app-button app-button--primary" autoFocus onClick={() => dialog.current?.close()}>Continue as Guest</button>
      <Link to={analyzerLogin} className="app-button app-button--secondary">Sign in</Link>
    </div>
  </dialog>;
}

export function SavePrediction({ result }: { result: Prediction }) {
  const { user, status } = useAuth();
  const navigate = useNavigate();
  if (user) return <SaveMetadata key={user.id} metadata={analysisMetadata(result)} />;
  return <div className="flex flex-wrap items-center gap-3">
    {status === 'ready' ? <button type="button" className="app-button app-button--primary" onClick={() => {
      pendingGuest = { metadata: analysisMetadata(result), expires: Date.now() + 10 * 60_000 };
      try { sessionStorage.setItem(draftKey, JSON.stringify(pendingGuest)); } catch { /* Memory fallback. */ }
      navigate(analyzerLogin);
    }}>Sign in to save analysis</button> : <p className="supporting-text text-sm">Saving requires an available account session.</p>}
  </div>;
}

export function PendingGuestSave() {
  const { user } = useAuth();
  const [draft, setDraft] = useState<{ owner: string; metadata: AnalysisMetadata } | null>(null);
  useEffect(() => {
    if (!user) {
      setDraft(null);
      return;
    }
    setDraft(current => current?.owner === user.id ? current : null);
    let raw = pendingGuest ? JSON.stringify(pendingGuest) : null;
    pendingGuest = undefined;
    try {
      raw ??= sessionStorage.getItem(draftKey);
      sessionStorage.removeItem(draftKey);
    } catch { /* Storage may be unavailable. */ }
    const metadata = readPendingAnalysis(raw);
    if (metadata) setDraft({ owner: user.id, metadata });
  }, [user?.id]);
  if (!draft || draft.owner !== user?.id) return null;
  return <section className="surface-panel mb-4 p-4">
    <h2 className="text-lg font-semibold">Save your previous prediction</h2>
    <p className="supporting-text">{draft.metadata.predicted_shot} · {(draft.metadata.model_score * 100).toFixed(1)}% model score</p>
    <SaveMetadata key={draft.owner} metadata={draft.metadata} onDiscard={() => setDraft(null)} />
  </section>;
}

export function SaveMetadata({ metadata, onDiscard }: { metadata: AnalysisMetadata; onDiscard?: () => void }) {
  const { user, client } = useAuth();
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
    };
  }, []);
  async function save() {
    if (!client || !user || request.current || state === 'saved') return;
    const controller = new AbortController();
    request.current = controller;
    setState('saving');
    try {
      await client.data.saveAnalysis(user.id, metadata, controller.signal);
      if (mounted.current && !controller.signal.aborted) setState('saved');
    } catch {
      if (mounted.current && !controller.signal.aborted) setState('error');
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return <div className="flex flex-wrap items-center gap-3">
    {state !== 'saved' && <button type="button" className="app-button app-button--primary" disabled={state === 'saving'}
      onClick={() => void save()}>{state === 'saving' ? 'Saving…' : state === 'error' ? 'Retry save' : 'Save Analysis'}</button>}
    {onDiscard && <button type="button" className="app-button app-button--secondary" disabled={state === 'saving'}
      onClick={onDiscard}>{state === 'saved' ? 'Done' : 'Discard'}</button>}
    {state === 'saved' && <p role="status">Analysis saved. <Link className="underline" to={authRoutes.history.path}>View History</Link></p>}
    {state === 'error' && <p role="alert">The save could not be confirmed. Check history before retrying.</p>}
  </div>;
}
