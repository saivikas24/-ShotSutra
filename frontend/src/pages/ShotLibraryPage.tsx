import { Search } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { YouTubeTutorialEmbed } from '../components/library/YouTubeTutorialEmbed';
import { cricketShots, difficulties, filterShots, findShot, shotCategories } from '../data/cricketShots';
import { learningHubRoute, publicRoutes } from '../routes/publicRoutes';

const library = publicRoutes.library.path;
const guidePath = (slug: string) => `${library}/${slug}`;
const phases = ['Stance', 'Footwork', 'Bat movement', 'Contact', 'Follow-through'];

function AnalyzerLink() {
  return <Link className="app-button app-button--primary" to={publicRoutes.analyzer.path}>
    Open Shot Analyzer
  </Link>;
}

export function ShotLibraryPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const category = shotCategories.find(value => value === params.get('category')) ?? '';
  const difficulty = difficulties.find(value => value === params.get('difficulty')) ?? '';
  const shots = filterShots(query, category, difficulty);
  const change = (key: string, value: string) => setParams(current => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  return (
    <div className="playbook">
      <header className="playbook-header">
        <div><p className="overline">Cricket playbook</p><h1 className="page-title">Shot Library</h1>
          <p className="editorial-intro">From a forward block to a reverse sweep. Explore the footwork, contact and follow-through behind each stroke.</p>
          <Link to={learningHubRoute.path} className="text-link">Cricket Learning Hub</Link>
        </div>
        <figure className="playbook-archive"><div role="img" aria-label="Victor Trumper steps out of his crease to drive" />
          <figcaption>Victor Trumper, c. 1905 · <a href="https://commons.wikimedia.org/wiki/File:Victor_Trumper_Drive.jpg">George Beldam, public domain</a></figcaption>
        </figure>
      </header>
      <div className="library-layout">
        <aside className="library-categories">
          <h2>Shot families</h2>
          <div role="group" aria-label="Filter by category" className="category-links">
            {(['', ...shotCategories] as const).map(item => <button type="button" key={item} aria-pressed={category === item} onClick={() => change('category', item)}>
              <span>{item || 'All categories'}</span><span>{item ? cricketShots.filter(shot => shot.category === item).length : cricketShots.length}</span>
            </button>)}
          </div>
          <label className="category-picker field-label"><span className="sr-only">Category</span><select className="control" value={category} onChange={event => change('category', event.currentTarget.value)}>
            <option value="">All categories</option>{shotCategories.map(item => <option key={item}>{item}</option>)}</select></label>
        </aside>
        <section className="library-index" aria-label="Shot guides">
          <div className="library-filters"><label className="field-label"><span className="sr-only">Search shots</span><span className="search-control">
            <Search size={17} aria-hidden="true" /><input type="search" className="control" placeholder="Search shots or playing situations" value={query} onChange={event => change('q', event.currentTarget.value)} /></span></label>
            <label className="field-label"><span className="sr-only">Difficulty</span><select className="control" value={difficulty} onChange={event => change('difficulty', event.currentTarget.value)}>
              <option value="">All levels</option>{difficulties.map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          <div className="index-count"><p role="status">{shots.length} of {cricketShots.length} shots</p>
            {(query || category || difficulty) && <button type="button" className="text-link" onClick={() => setParams({}, { replace: true })}>Clear filters</button>}</div>
          {shots.length ? <ul>{shots.map(shot => <li key={shot.slug}><Link className="playbook-row" to={guidePath(shot.slug)}>
            <div><p className="shot-family">{shot.category}</p><h2>{shot.name}</h2></div>
            <p className="row-description">{shot.description}</p><span className="row-level">{shot.difficulty}</span>
          </Link></li>)}</ul> : <div className="workspace-empty"><h2>No shots match your filters</h2><p>Try a shorter search or clear the filters.</p></div>}
          <div className="guide-end"><p>Have a batting clip to review?</p><AnalyzerLink /></div>
        </section>
      </div>
    </div>
  );
}

export function ShotDetailPage() {
  const { slug } = useParams();
  const shot = findShot(slug);
  const back = <Link to={library} className="text-link">Shot Library</Link>;
  if (!shot) return <section className="w-full space-y-4"><h1 className="page-title">Shot guide not found</h1>{back}</section>;
  const related = shot.related.map(findShot).filter(item => item !== undefined);

  return (
    <article className="shot-guide" aria-labelledby="shot-guide-title">
      {back}
      <header className="guide-heading">
        <p className="overline">{shot.category} · {shot.difficulty}</p>
        <h1 id="shot-guide-title" className="page-title">{shot.name}</h1>
        <p className="editorial-intro">{shot.description}</p>
      </header>
      <div className="guide-columns">
        <section className="execution" aria-labelledby="shot-execution">
          <h2 id="shot-execution" className="section-title">How to play it</h2>
          <ol className="execution-list">
            {shot.execution.map((step, index) => (
              <li key={phases[index]} className="execution-step">
                <span className="step-number"
                  aria-hidden="true">{index + 1}</span>
                <div><h3 className="font-semibold">{phases[index]}</h3><p className="supporting-text">{step}</p></div>
              </li>
            ))}
          </ol>
        </section>
        <div className="guide-aside">
          <section className="guide-topic"><h2 className="text-xl font-semibold">When to play it</h2><p className="supporting-text">{shot.situation}</p></section>
          <section className="guide-topic">
            <h2 className="text-xl font-semibold">Common mistakes</h2>
            <ul className="supporting-text list-disc space-y-1 pl-5">{shot.mistakes.map(mistake => <li key={mistake}>{mistake}</li>)}</ul>
          </section>
          <section className="guide-topic">
            <h2 className="text-xl font-semibold">Coaching cue and safe practice</h2>
            <p className="supporting-text">{shot.coachingTip}</p>
            <p className="supporting-text">{shot.practice}</p>
            <p className="supporting-text text-sm">Keep the hitting area clear. Use suitable protective equipment and coach supervision before moving to hard-ball practice.</p>
          </section>
        </div>
      </div>
      {shot.tutorial && <YouTubeTutorialEmbed key={shot.slug} tutorial={shot.tutorial} />}
      <section className="related-guides" aria-labelledby="related-shots">
        <h2 id="related-shots" className="text-xl font-semibold">Related shots</h2>
        <ul className="flex flex-wrap gap-2">
          {related.map(item => (
            <li key={item.slug}><Link className="text-link" to={guidePath(item.slug)}>{item.name}</Link></li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--color-divider)] pt-5">
        <p>Review your own batting clip.</p>
        <AnalyzerLink />
      </div>
    </article>
  );
}
