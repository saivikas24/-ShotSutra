const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { StaticRouter } = require('react-router');

function bundle(path, mocks = {}) {
  const { text } = buildSync({
    entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    packages: 'external', external: ['../services/api'], loader: { '.css': 'empty' },
    define: { 'import.meta.env.VITE_SHOTSUTRA_MODEL_VERSION': 'undefined' },
  }).outputFiles[0];
  const module = { exports: {} };
  new Function('module', 'exports', 'require', text)(module, module.exports, id => mocks[id] ?? require(id));
  return module.exports;
}

const { buildShotCommentary } = bundle('src/utils/shotCommentary.ts');
const { cricketShots } = bundle('src/data/cricketShots.ts');
const { ShotCommentary } = bundle('src/components/analyzer/ShotCommentary.tsx');
const entry = (name, index, score) => ({ class_name: name, class_index: index, score });
const prediction = {
  top_class: 'Cover Drive', top_score: .70, model_version: 'v4',
  top5: [entry('Cover Drive', 0, .70), entry('Straight Drive', 12, .20), entry('Defensive', 1, .05),
    entry('Flick', 3, .03), entry('Pull', 8, .02)],
  sampled_frame_count: 15, valid_frame_count: 9, grad_cam_available: true,
};
const h = React.createElement;
const render = result => renderToString(h(StaticRouter, { location: '/analyzer' }, h(ShotCommentary, { result })));

test('All 15 model labels reuse their matching educational content and tutorial links', () => {
  assert.equal(cricketShots.length, 15);
  for (const shot of cricketShots) {
    const result = { ...prediction, top_class: shot.name, top5: [] };
    assert.equal(buildShotCommentary(result).shot.coachingTip, shot.coachingTip);
    const markup = render(result);
    assert.ok(markup.includes(`/shot-library/${shot.slug}`));
    assert.ok(markup.includes(`watch?v=${shot.tutorial.videoId}`));
    assert.match(markup, /Common mistakes to review/);
  }
  const defensive = render({ ...prediction, top_class: 'Defensive' });
  assert.match(defensive, /mMQTV--fKv0&amp;t=264s/);
});

test('Strong and close rankings use the actual margin and ranked alternatives', () => {
  const clear = buildShotCommentary(prediction);
  assert.equal(clear.interpretation.label, 'Clear lead in this ranking');
  assert.ok(Math.abs(clear.margin - .50) < 1e-10);
  assert.deepEqual(clear.alternatives, prediction.top5.slice(1));
  const close = buildShotCommentary({ ...prediction, top_score: .54,
    top5: [entry('Cover Drive', 0, .54), entry('Straight Drive', 12, .44)] });
  assert.equal(close.interpretation.label, 'Close prediction');
  assert.match(close.interpretation.guidance, /Straight Drive/);
  const tied = buildShotCommentary({ ...prediction, top_score: .46,
    top5: [entry('Cover Drive', 0, .46), entry('Straight Drive', 12, .46)] });
  assert.equal(tied.margin, 0);
});

test('Missing fields, inconsistent ranks, unknown classes and V3 are handled safely', () => {
  assert.equal(buildShotCommentary({}), null);
  assert.equal(buildShotCommentary({ ...prediction, top5: [prediction.top5[0]] }).margin, null);
  const unknown = { top_class: 'Unknown shot', top_score: NaN, model_version: 'v4', sampled_frame_count: 4, valid_frame_count: 5 };
  assert.deepEqual(buildShotCommentary(unknown).alternatives, []);
  assert.equal(buildShotCommentary(unknown).topScore, null);
  assert.equal(buildShotCommentary(unknown).crops, null);
  assert.match(render(unknown), /A Shot Library guide is unavailable/);
  const legacy = { ...prediction, model_version: 'v3' };
  assert.equal(buildShotCommentary(legacy).crops, null);
  assert.match(render(legacy), /V3 top shot/);
  assert.doesNotMatch(render(legacy), /Crop coverage/);
});

test('Partial crop coverage reports actual frame counts without assigning a cause', () => {
  assert.deepEqual(buildShotCommentary(prediction).crops, { requested: 15, valid: 9, omitted: 6 });
  assert.match(render(prediction), /6 requested frames did not contribute a usable crop/);
  assert.equal(buildShotCommentary({ ...prediction, valid_frame_count: 15 }).crops.omitted, 0);
});

function find(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  if (!React.isValidElement(node)) return undefined;
  return predicate(node) ? node : find(node.props.children, predicate);
}

test('Analyzer hides commentary after replacement, removal and failure, and ignores a stale success', async t => {
  const slots = [];
  let cursor = 0;
  const pending = [];
  const hooks = {
    ...React,
    useState(initial) {
      const key = cursor++;
      if (!(key in slots)) slots[key] = initial;
      return [slots[key], value => { slots[key] = value; }];
    },
    useRef(initial) {
      const key = cursor++;
      return slots[key] ??= { current: initial };
    },
    useLayoutEffect() {},
  };
  const previousWindow = globalThis.window;
  globalThis.window = { setTimeout: () => 0, clearTimeout: () => {} };
  t.after(() => { globalThis.window = previousWindow; });
  const { AnalyzerPage } = bundle('src/pages/AnalyzerPage.tsx', {
    react: hooks,
    '../services/api': { ApiError: Error, predictVideo: (_file, signal) => new Promise((resolve, reject) => {
      pending.push({ signal, resolve, reject });
    }) },
  });
  function tree() {
    cursor = 0;
    return AnalyzerPage({ health: null, readiness: 'Ready' });
  }
  const commentary = () => find(tree(), node => node.type.name === 'ShotCommentary');
  const video = name => new File(['clip'], name);
  const replace = name => {
    find(tree(), node => node.type === 'input' && node.props.type === 'file')
      .props.onChange({ currentTarget: { files: [video(name)], value: name } });
    find(tree(), node => node.type.name === 'VideoPreview').props.onValidation(null);
  };
  const analyse = () => find(tree(), node => node.type === 'button' && node.props.className?.includes('analyzer-submit')).props.onClick();
  replace('first.mp4');
  const stale = analyse();
  replace('second.mp4');
  const current = analyse();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve({ ...prediction, top_class: 'Pull' });
  await current;
  pending[0].resolve(prediction);
  await stale;
  assert.equal(commentary().props.result.top_class, 'Pull');
  replace('third.mp4');
  assert.equal(commentary(), undefined);
  const success = analyse();
  pending[2].resolve(prediction);
  await success;
  const failure = analyse();
  assert.equal(commentary(), undefined);
  pending[3].reject(new Error('Prediction failed'));
  await failure;
  assert.equal(commentary(), undefined);
  replace('fourth.mp4');
  const final = analyse();
  pending[4].resolve(prediction);
  await final;
  const preview = find(tree(), node => node.type.name === 'VideoPreview');
  preview.props.onRemove();
  assert.equal(commentary(), undefined);
});
