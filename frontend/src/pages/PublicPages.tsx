import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { learningHubRoute, publicRoutes } from '../routes/publicRoutes';
import { modelLabel, modelProfile, modelProfiles } from '../modelConfig';

export function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="w-full max-w-2xl space-y-4">
      <h1 className="page-title">{title}</h1>
      {children}
    </section>
  );
}

export function NotFoundPage() {
  return (
    <PublicPage title="Page not found">
      <p className="supporting-text">Check the address or choose a page below.</p>
      <div className="flex flex-wrap gap-3">
        <Link className="app-button app-button--primary" to={publicRoutes.home.path}>Back to Home</Link>
        <Link className="app-button app-button--secondary" to={publicRoutes.analyzer.path}>Open AI Analyzer</Link>
      </div>
    </PublicPage>
  );
}

const pipeline = [
  ['Find the batting area', 'V4 samples up to 15 source frames, detects the striker and bat, and crops around the batter. Available segmentation masks are blended into the crop.'],
  ['Classify the sequence', 'EfficientNetV2-S extracts spatial features and a GRU classifies 15 samples. Some crops repeat when fewer than 15 are usable. V4 averages the class scores from the original and horizontally flipped sequences.'],
  ['Inspect the result', 'Detection Studio shows source frames, boxes, crops, and available masks. On CPU, AI Vision computes Grad-CAM through both V4 branches and aligns the overlays to the source crop.'],
] as const;

export function TechnologyPage() {
  return <article className="technology-page">
    <header className="editorial-heading"><p className="overline">Research &amp; methodology</p>
      <h1 className="page-title">Technology</h1>
      <p className="editorial-intro">How the Analyzer turns a sequence of batting frames into a ranked shot prediction.</p>
    </header>
    <div className="research-spread">
      <section><h2 className="section-title">How V4 reads a clip</h2>
        <ol className="method-list">{pipeline.map(([title, body]) => <li key={title}><h3>{title}</h3><p>{body}</p></li>)}</ol>
      </section>
      <aside className="benchmark"><p className="overline">Held-out evaluation</p><h2>Research benchmark</h2>
        <dl><div><dt>Test accuracy</dt><dd>{modelProfiles.v4.accuracy}%</dd></div>
          <div><dt>Macro F1</dt><dd>{modelProfiles.v4.macroF1}%</dd></div></dl>
        <p>V4 results on the held-out CricShot10k test split. Macro F1 gives each shot class equal weight.</p>
        <p>The full dataset contains 10,091 videos across 15 classes. The original frame extraction produced 161,456 frames.</p>
      </aside>
    </div>
    <section className="method-note"><h2 className="section-title">Compatibility and limits</h2>
      <div><p>This Analyzer uses {modelLabel} ({modelProfile.architecture}). V3 reads 16 sampled frames. V4 requires usable batter crops. AI Vision runs on CPU for both versions.</p>
        <p>Scores rank the candidate shots for a clip. Grad-CAM shows sampled attribution. Neither measure evaluates a player’s technique.</p>
        <Link className="text-link" to={publicRoutes.analyzer.path}>Open Analyzer</Link></div>
    </section>
  </article>;
}

export function AboutPage() {
  return <article className="about-page">
    <header className="about-spread"><div className="editorial-heading"><p className="overline">The project</p>
      <h1 className="page-title">About ShotSutra</h1>
      <p className="editorial-intro">A way to read cricket through the shots that make the game.</p>
      <p className="supporting-text">ShotSutra connects a batting clip to a shot name, the frames behind the prediction and a guide to the stroke. It is an educational project for players, coaches and learners.</p>
    </div><figure className="about-photo"><div role="img" aria-label="Sachin Tendulkar drives against Australia in 2010" />
      <figcaption>Tendulkar against Australia, 2010. <a href="https://commons.wikimedia.org/wiki/File:Sachin_Tendulkar_drives_a_ball_2010.jpg">Pulkit Sinha</a> · <a href="https://creativecommons.org/licenses/by-sa/2.0/">CC BY-SA 2.0</a></figcaption>
    </figure></header>
    <div className="about-sections">
      <section><h2 className="section-title">Review a clip</h2><p>Run a prediction as a guest. Inspect the frames with Detection Studio on V4 and explore the model’s attribution with AI Vision on CPU. Sign in to save the result to your history.</p>
        <Link className="text-link" to={publicRoutes.analyzer.path}>Try the Analyzer</Link></section>
      <section><h2 className="section-title">Learn the game</h2><p>Each shot guide pairs general coaching cues with a credited tutorial. The Learning Hub covers batting fundamentals, cricket rules, equipment and safe practice.</p>
        <div className="guide-links"><Link className="text-link" to={publicRoutes.library.path}>Explore Shot Library</Link>
          <Link className="text-link" to={learningHubRoute.path}>Cricket Learning Hub</Link></div></section>
    </div>
  </article>;
}
