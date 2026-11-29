const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { StaticRouter } = require('react-router');

function bundle(entry) {
  const { text } = buildSync({
    entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
    packages: 'external', loader: { '.css': 'empty', '.webp': 'dataurl' },
    define: { 'import.meta.env': '{}' },
  }).outputFiles[0];
  const module = { exports: {} };
  new Function('module', 'exports', 'require', text)(module, module.exports, require);
  return module.exports;
}

const { LearningHubPage } = bundle('src/pages/LearningHubPage.tsx');
const { HomePage } = bundle('src/pages/HomePage.tsx');
const { Header } = bundle('src/components/layout/Header.tsx');
const { Footer } = bundle('src/components/layout/Footer.tsx');
const { ShotLibraryPage } = bundle('src/pages/ShotLibraryPage.tsx');
const { fundamentals, faqGroups, references } = bundle('src/data/cricketLearning.ts');
const { findShot } = bundle('src/data/cricketShots.ts');
const { learningHubRoute } = bundle('src/routes/publicRoutes.ts');
const h = React.createElement;
const render = (component, location = learningHubRoute.path) =>
  renderToString(h(StaticRouter, { location }, h(component)));

test('Learning Hub is linked from primary navigation, the shared footer and Shot Library', () => {
  assert.equal(learningHubRoute.path, '/learn');
  for (const markup of [render(Header), render(Footer), render(ShotLibraryPage, '/shot-library')]) {
    assert.match(markup, /href="\/learn"[^>]*>Cricket Learning Hub<\/a>/);
  }
});

test('Learning Hub jump links, coaching guides and references resolve to the intended destinations', () => {
  const markup = render(LearningHubPage);
  for (const id of ['batting-fundamentals', 'cricket-knowledge', 'fielding-positions', 'equipment', 'faqs']) {
    assert.ok(markup.includes(`href="#${id}"`) && markup.includes(`id="${id}" tabindex="-1"`));
  }
  assert.deepEqual(fundamentals.map(item => item.title), ['Stance', 'Grip', 'Backlift', 'Footwork', 'Contact', 'Follow-through']);
  for (const item of fundamentals) {
    assert.ok(item.explanation && item.mistake && item.cue);
    assert.ok(findShot(item.shot) && markup.includes(`href="/shot-library/${item.shot}"`));
  }
  for (const { href } of Object.values(references).flat()) assert.ok(markup.includes(`href="${href}"`));
  for (const label of ['Delivery types', 'Fielding positions', 'Match formats', 'English willow and Kashmir willow', 'Beginner equipment checklist']) {
    assert.ok(markup.includes(label));
  }
  assert.match(markup, /href="\/analyzer"/);
  assert.match(markup, /href="\/shot-library"/);
});

test('FAQs use native disclosure controls and reflect Analyzer limits and privacy', () => {
  const markup = render(LearningHubPage);
  const count = faqGroups.flatMap(group => group.questions).length;
  assert.equal((markup.match(/<details/g) ?? []).length, count);
  assert.equal((markup.match(/<summary>/g) ?? []).length, count);
  assert.doesNotMatch(markup, /<details[^>]*\sopen/);
  for (const text of ['MP4 or AVI clip up to 52.4288 MB', '20 seconds', 'either orientation', '76.45%', 'temporary upload', 'browser codec support', 'Grad-CAM']) {
    assert.ok(markup.includes(text));
  }
});

test('Home links to the learning showcase and keeps all FAQ answers on the Hub', () => {
  const markup = render(HomePage, '/');
  assert.match(markup, /href="\/learn"[^>]*>Explore the Cricket Learning Hub/);
  for (const group of faqGroups) for (const { question } of group.questions) assert.ok(!markup.includes(question));
  assert.ok(!markup.includes('From clip to commentary'));
});
