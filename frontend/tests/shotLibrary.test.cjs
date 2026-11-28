const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { StaticRouter, Routes, Route } = require('react-router');

function bundle(entry, requireModule = require) {
  const { text } = buildSync({
    entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
    packages: 'external',
  }).outputFiles[0];
  const module = { exports: {} };
  new Function('module', 'exports', 'require', text)(module, module.exports, requireModule);
  return module.exports;
}

const { cricketShots, filterShots, findShot } = bundle('src/data/cricketShots.ts');
const { ShotLibraryPage, ShotDetailPage } = bundle('src/pages/ShotLibraryPage.tsx');

test('Knowledge base matches model order and every guide has complete coaching content', () => {
  const model = readFileSync('../backend/app/models/cricshot_v4.py', 'utf8');
  const classes = [...model.match(/^CLASSES = \(([\s\S]*?)\)/m)[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.equal(classes.length, 15);
  assert.deepEqual(cricketShots.map(shot => shot.name), classes);
  assert.equal(new Set(cricketShots.map(shot => shot.slug)).size, 15);
  for (const shot of cricketShots) {
    assert.equal(shot.execution.length, 5);
    assert.ok(shot.mistakes.length >= 2 && shot.related.length > 0);
    for (const text of [shot.description, shot.situation, shot.coachingTip, shot.practice, ...shot.execution, ...shot.mistakes]) {
      assert.ok(text.trim());
    }
    assert.ok(shot.related.every(slug => slug !== shot.slug && findShot(slug)));
  }
});

test('Search is case-insensitive and combines category and difficulty', () => {
  assert.deepEqual(filterShots('  SQUARE   CUT  ', 'Cuts', 'Intermediate').map(shot => shot.name), ['Square Cut']);
  assert.equal(filterShots('square cut', 'Drives', '').length, 0);
  assert.ok(filterShots('spin', 'Sweeps and scoops', 'Advanced').some(shot => shot.name === 'Reverse Sweep'));
  assert.equal(filterShots('no matching shot', '', '').length, 0);
});

const h = React.createElement;
function render(path) {
  return renderToString(h(StaticRouter, { location: path },
    h(Routes, null,
      h(Route, { path: '/shot-library', element: h(ShotLibraryPage) }),
      h(Route, { path: '/shot-library/:slug', element: h(ShotDetailPage) }))));
}

test('Library renders all guide links, URL filters, and the empty state', () => {
  const markup = render('/shot-library');
  for (const shot of cricketShots) assert.ok(markup.includes(`href="/shot-library/${shot.slug}"`));
  const filtered = render('/shot-library?q=square+cut&category=Cuts&difficulty=Intermediate');
  assert.ok(filtered.includes('1<!-- --> of <!-- -->15'));
  assert.ok(filtered.includes('href="/shot-library/square-cut"'));
  assert.ok(!filtered.includes('href="/shot-library/cover-drive"'));
  assert.match(render('/shot-library?q=not-a-shot'), /No shots match/);
});

test('All detail URLs render guidance, related links and the Analyzer CTA', () => {
  for (const shot of cricketShots) {
    const markup = render(`/shot-library/${shot.slug}`);
    assert.ok(markup.includes(`>${shot.name}</h1>`));
    for (const heading of ['Stance', 'Footwork', 'Bat movement', 'Contact', 'Follow-through', 'Related shots']) {
      assert.ok(markup.includes(`>${heading}<`));
    }
    assert.ok(markup.includes('href="/analyzer"'));
    assert.ok(shot.related.every(slug => markup.includes(`href="/shot-library/${slug}"`)));
    assert.doesNotMatch(markup, /<iframe/);
    assert.match(markup, /Load YouTube tutorial/);
    assert.match(markup, /Watch on YouTube/);
  }
  assert.match(render('/shot-library/unknown'), /Shot guide not found/);
});

test('All 15 guides credit eight tutorials and the five masterclass links start at their indexed chapters', () => {
  const chapters = { defensive: 264, 'upper-cut': 812, sweep: 876, scoop: 1036, 'down-the-wicket': 1109 };
  assert.equal(new Set(cricketShots.map(shot => shot.tutorial.videoId)).size, 8);
  for (const shot of cricketShots) {
    const { videoId, title, creator, startSeconds } = shot.tutorial;
    assert.match(videoId, /^[\w-]{11}$/);
    assert.ok(title.trim() && creator.trim());
    assert.equal(startSeconds, chapters[shot.slug]);
    const markup = render(`/shot-library/${shot.slug}`);
    assert.ok(markup.includes(creator));
    assert.ok(markup.includes(`https://www.youtube.com/watch?v=${videoId}${startSeconds ? `&amp;t=${startSeconds}s` : ''}`));
  }
});

test('The loaded player uses the privacy-enhanced host, chapter offset, and no autoplay', () => {
  const { YouTubeTutorialEmbed } = bundle('src/components/library/YouTubeTutorialEmbed.tsx', id =>
    id === 'react' ? { ...React, useState: () => [true, () => {}] } : require(id));
  const markup = renderToString(h(YouTubeTutorialEmbed, { tutorial: findShot('defensive').tutorial }));
  assert.match(markup, /<iframe/);
  assert.match(markup, /https:\/\/www\.youtube-nocookie\.com\/embed\/mMQTV--fKv0\?start=264/);
  assert.doesNotMatch(markup, /autoplay/i);
  assert.equal(renderToString(h(YouTubeTutorialEmbed, { tutorial: { videoId: '../invalid' } })), '');
});
