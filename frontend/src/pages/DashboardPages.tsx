import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Search, Trash2 } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { HISTORY_PAGE_SIZE, matchingShotNames, shotNames, summarizeCounts, weekStart, type AccountData, type SavedAnalysis } from '../auth/accountData';
import { PersonalArea } from '../components/layout/PersonalArea';
import { cricketShots } from '../data/cricketShots';
import { authRoutes } from '../auth/authRoutes';
import { publicRoutes } from '../routes/publicRoutes';

const newest = { shotNames, ascending: false, page: 0 };
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function ShotLink({ row }: { row: SavedAnalysis }) {
  const shot = cricketShots.find(item => item.name === row.predicted_shot);
  return shot ? <Link className="shot-link" to={`${publicRoutes.library.path}/${shot.slug}`}>{row.predicted_shot}</Link> : <span>{row.predicted_shot}</span>;
}

function EmptyHistory() {
  return <div className="workspace-empty"><h2>Your first saved shot</h2>
    <p>Analyse a clip and choose Save Analysis. You’ll find the shot, score and date here.</p></div>;
}

export async function loadDashboard(db: AccountData, owner: string, signal: AbortSignal) {
  const [name, latest, total, weekly, ...counts] = await Promise.all([
    db.getProfile(owner, signal).catch(() => undefined), db.history(owner, newest, signal), db.count(owner, {}, signal),
    db.count(owner, { since: weekStart() }, signal),
    ...shotNames.map(shot => db.count(owner, { shot }, signal)),
  ]);
  return { name, recent: latest.rows.slice(0, 5), total, weekly, ...summarizeCounts(counts) };
}

export function DashboardPage() {
  const { user, client } = useAuth();
  const [dashboard, setDashboard] = useState<Awaited<ReturnType<typeof loadDashboard>>>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const owner = user?.id;
  useEffect(() => {
    if (!owner || !client) return;
    const ctrl = new AbortController();
    setDashboard(undefined);
    setFailed(false);
    void loadDashboard(client.data, owner, ctrl.signal).then(value => {
      if (!ctrl.signal.aborted) setDashboard(value);
    }).catch(() => {
      if (!ctrl.signal.aborted) setFailed(true);
    });
    return () => ctrl.abort();
  }, [client, owner, retry]);

  return <PersonalArea title={dashboard?.name ? `Welcome, ${dashboard.name}` : 'Dashboard'}>
    {failed ? <div className="account-feedback"><p role="alert">Could not load your dashboard.</p>
      <button type="button" className="app-button app-button--secondary" onClick={() => setRetry(retry + 1)}>Retry</button></div>
      : !dashboard ? <p className="account-feedback" role="status">Loading dashboard…</p> : <>
        {dashboard.name === undefined && <p className="supporting-text">Your display name could not be loaded.</p>}
        <dl className="personal-metrics">
          <div><dt>Total saved</dt><dd>{dashboard.total}</dd></div>
          <div><dt>Distinct shots</dt><dd>{dashboard.distinct}</dd></div>
          <div><dt title="Since Monday in your local time zone">Saved this week</dt><dd>{dashboard.weekly}</dd></div>
          <div className="frequent-shot"><dt>Most frequent</dt><dd>{dashboard.mostFrequent.join(', ') || 'None yet'}</dd></div>
        </dl>
        {dashboard.total === 0 ? <EmptyHistory /> : <div className="dashboard-columns">
          <section><div className="section-heading"><h2 className="section-title">Shot distribution</h2><span>Saved clips</span></div>
            <ol className="distribution">{dashboard.distribution.map(({ shot, count }) => <li key={shot}>
              <span>{shot}</span><span className="distribution-track" aria-hidden="true">
                <i style={{ width: `${100 * count / dashboard.total}%` }} /></span><strong>{count}</strong>
            </li>)}</ol>
          </section>
          <section><div className="section-heading"><h2 className="section-title">Recent analyses</h2><Link className="text-link" to={authRoutes.history.path}>View history</Link></div>
            <ul className="recent-list">{dashboard.recent.map(row => <li key={row.id}>
              <div><ShotLink row={row} /><time dateTime={row.created_at}>{dateFormat.format(new Date(row.created_at))}</time></div>
              <span aria-label={`Model score ${(row.model_score * 100).toFixed(1)}%`}>{(row.model_score * 100).toFixed(1)}%</span>
            </li>)}</ul>
          </section>
        </div>}
      </>}
  </PersonalArea>;
}

export function HistoryPage() {
  const { client, user } = useAuth();
  const owner = user?.id;
  const [search, setSearch] = useState('');
  const [shot, setShot] = useState('');
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState<{ rows: SavedAnalysis[]; total: number }>();
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<SavedAnalysis | null>(null);
  const [deletion, setDeletion] = useState<'idle' | 'busy' | 'error'>('idle');
  const deleteBusy = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!owner || !client) return;
    const ctrl = new AbortController();
    setHistory(undefined);
    setFailed(false);
    void client.data.history(owner, { shotNames: matchingShotNames(search, shot), ascending, page }, ctrl.signal)
      .then(value => {
        if (ctrl.signal.aborted) return;
        const last = Math.max(0, Math.ceil(value.total / HISTORY_PAGE_SIZE) - 1);
        if (page > last) setPage(last);
        else setHistory(value);
      }).catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    return () => ctrl.abort();
  }, [client, owner, search, shot, ascending, page, revision]);
  useEffect(() => {
    if (selection && !dialog.current?.open) dialog.current?.showModal();
  }, [selection]);
  async function remove() {
    if (!client || !owner || !selection || deleteBusy.current) return;
    deleteBusy.current = true;
    setDeletion('busy');
    try {
      await client.data.deleteAnalysis(owner, selection.id);
      if (!mounted.current) return;
      setDeletion('idle');
      dialog.current?.close();
      setRevision(current => current + 1);
    } catch {
      if (mounted.current) setDeletion('error');
    } finally {
      deleteBusy.current = false;
    }
  }
  return <PersonalArea title="Analysis history">
    <div className="history-toolbar">
      <label className="field-label">Search shots<span className="search-control"><Search size={17} aria-hidden="true" />
        <input className="control" type="search" placeholder="Search by shot name" value={search} onChange={event => { setSearch(event.currentTarget.value); setPage(0); }} /></span></label>
      <label className="field-label">Shot type<select className="control" value={shot} onChange={event => { setShot(event.currentTarget.value); setPage(0); }}>
        <option value="">All shots</option>{shotNames.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="field-label">Sort by date<select className="control" value={ascending ? 'oldest' : 'newest'} onChange={event => { setAscending(event.currentTarget.value === 'oldest'); setPage(0); }}>
        <option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
    </div>
    <section className="history-results">
      <h2 ref={heading} tabIndex={-1} className="overline">Saved results{history && ` · ${history.total}`}</h2>
      {failed ? <div className="account-feedback"><p role="alert">Could not load saved analyses.</p><button className="app-button app-button--secondary" type="button" onClick={() => setRevision(revision + 1)}>Retry</button></div>
        : !history ? <p className="account-feedback" role="status">Loading history…</p>
          : !history.rows.length ? search || shot ? <div className="workspace-empty"><h3>No matching analyses</h3>
            <p>Try another shot name or clear your filters.</p><button className="text-link" onClick={() => { setShot(''); setSearch(''); setPage(0); }}>Clear filters</button></div> : <EmptyHistory />
          : <><table className="history-table"><caption className="sr-only">Saved shot analyses</caption>
            <thead><tr>{['Shot', 'Model score', 'Saved on', 'Model / crops', 'Actions'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{history.rows.map(row => <tr key={row.id}>
              <th scope="row"><ShotLink row={row} /></th>
              <td className="history-score">{(row.model_score * 100).toFixed(1)}%<small> model score</small></td>
              <td className="history-date"><time dateTime={row.created_at}>{dateFormat.format(new Date(row.created_at))}<small>{timeFormat.format(new Date(row.created_at))}</small></time></td>
              <td className="history-model">{row.model_version.toUpperCase()}{row.model_version === 'v4' && row.valid_crop_count != null && row.requested_frame_count != null && <small>{row.valid_crop_count}/{row.requested_frame_count} crops</small>}</td>
              <td className="history-action"><button type="button" className="delete-action" title="Delete saved analysis" aria-label={`Delete ${row.predicted_shot} analysis`} onClick={event => {
                opener.current = event.currentTarget;
                setDeletion('idle');
                setSelection(row);
              }}><Trash2 size={17} aria-hidden="true" /></button></td>
            </tr>)}</tbody></table>
            {history.total > HISTORY_PAGE_SIZE && <nav className="pagination" aria-label="History pages">
              <button type="button" className="app-button app-button--secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span role="status">Page {page + 1} of {Math.ceil(history.total / HISTORY_PAGE_SIZE)}</span>
              <button type="button" className="app-button app-button--secondary" disabled={(page + 1) * HISTORY_PAGE_SIZE >= history.total} onClick={() => setPage(page + 1)}>Next</button>
            </nav>}
          </>}
    </section>
    <dialog ref={dialog} aria-labelledby="delete-analysis-title" className="surface-panel w-[min(92vw,27rem)] space-y-3 p-5 text-[var(--color-text)] backdrop:bg-black/70"
      onCancel={event => { if (deleteBusy.current) event.preventDefault(); }} onClose={() => {
        setSelection(null);
        if (opener.current?.isConnected) opener.current.focus();
        else heading.current?.focus();
      }}>
      <h2 id="delete-analysis-title" className="text-xl font-semibold">Delete saved analysis?</h2>
      <p>{selection?.predicted_shot} will be removed from your history.</p>
      {deletion === 'error' && <p role="alert">Could not confirm deletion. Close and refresh history before trying again.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="app-button app-button--secondary" autoFocus disabled={deletion === 'busy'} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="app-button app-button--danger" disabled={deletion === 'busy' || deletion === 'error'} onClick={() => void remove()}>
          {deletion === 'busy' ? 'Deleting…' : 'Delete analysis'}
        </button>
      </div>
    </dialog>
  </PersonalArea>;
}
