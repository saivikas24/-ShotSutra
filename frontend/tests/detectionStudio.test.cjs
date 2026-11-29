// Run with node --test tests/detectionStudio.test.cjs from frontend.
const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function bundle(entry, version, externalizeReact = false) {
  const { text } = buildSync({
    entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
    external: externalizeReact ? ['react', 'react/*', 'lucide-react'] : [],
    define: { 'import.meta.env.VITE_SHOTSUTRA_MODEL_VERSION': version === undefined ? 'undefined' : JSON.stringify(version) },
  }).outputFiles[0];
  const bundled = { exports: {} };
  new Function('module', 'exports', 'require', text)(bundled, bundled.exports, require);
  return bundled.exports;
}

const scores = Array.from({ length: 15 }, (_, index) => ({
  class_index: index, class_name: `Class ${index}`, score: (index + 1) / 120,
}));
const prediction = {
  top_class: scores[14].class_name, top_score: scores[14].score, top5: scores.slice(-5).reverse(),
  device: 'cpu', processing_time_ms: 20, checkpoint_epoch: 7,
};
const frame = {
  source_frame_index: 6, estimated_timestamp_s: 0.2, original_width: 640, original_height: 360,
  striker: { xyxy: [20, 30, 80, 90], score: .9 }, bat: null, crop_xyxy: [14, 30, 86, 90],
  crop_output_size: [224, 224], crop_interpolation: 'linear', segmentation_available: false,
  original: null, crop: null, segmentation: null,
};
const gallery = {
  nominal_fps: 30, encoding_ms: 3, timestamp_basis: 'zero_based_source_frame_index / nominal_fps',
  frames: [frame], samples: Array.from({ length: 15 }, (_, index) => ({ sample_index: index, retained_index: 0 })),
};
const v4 = {
  ...prediction, checkpoint_epoch: 20, model_version: 'v4', precision: 'cpu_fp32',
  tta_method: 'original_horizontal_flip_probability_mean', all_scores: scores, sampled_frame_count: 12,
  valid_frame_count: 1, input_frame_count: 15, preprocessing_ms: 10, classification_ms: 10, grad_cam_available: false,
};

test('The unset frontend defaults to V4 and Studio remains opt-in', async t => {
  const { predictVideo } = bundle('src/services/api.ts', undefined);
  const signal = new AbortController().signal;
  const clip = new File(['example'], 'clip.avi');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.signal, signal);
    assert.equal(options.body.get('video').name, clip.name);
    return Response.json(url.includes('?') ? { ...v4, detection_studio: gallery } : v4);
  });
  assert.deepEqual(await predictVideo(clip, signal, false, async () => 'Bearer fixture'), v4);
  assert.deepEqual((await predictVideo(clip, signal, true, async () => 'Bearer fixture')).detection_studio, gallery);
  assert.deepEqual(calls, ['/api/v4/predict', '/api/v4/predict?include_detection_studio=true']);
});

test('Studio accepts portrait source dimensions', async t => {
  const { predictVideo } = bundle('src/services/api.ts', 'v4');
  const portrait = { ...gallery, frames: [{ ...frame, original_width: 1080, original_height: 1920 }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...v4, detection_studio: portrait }));
  const reply = await predictVideo(new File(['example'], 'portrait.mp4'), new AbortController().signal,
    true, async () => 'Bearer fixture');
  assert.deepEqual(reply.detection_studio, portrait);
});

test('Invalid sample mapping or missing gallery retains the V4 prediction', async t => {
  const { predictVideo } = bundle('src/services/api.ts', 'v4');
  let extra = { ...gallery, samples: [...gallery.samples.slice(0, 14), { sample_index: 14, retained_index: 1 }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...v4, detection_studio: extra }));
  const clip = new File(['example'], 'clip.avi');
  for (const value of [extra, null, { ...gallery, frames: [{ ...frame, crop_xyxy: [0, 0, 999, 360] }] }]) {
    extra = value;
    const reply = await predictVideo(clip, new AbortController().signal, true, async () => 'Bearer fixture');
    assert.equal(reply.top_class, v4.top_class);
    assert.equal(reply.detection_studio, null);
    assert.match(reply.detection_studio_error, /usable Detection Studio gallery/);
  }
});

test('V3 never requests Studio artifacts', async t => {
  const { predictVideo } = bundle('src/services/api.ts', 'v3');
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/predict');
    return Response.json(prediction);
  });
  assert.equal((await predictVideo(new File(['x'], 'clip.mp4'), new AbortController().signal, true, async () => 'Bearer fixture')).model_version, 'v3');
});

test('Gallery renders four views, all 15 controls and unavailable artifacts', () => {
  const { DetectionStudio } = bundle('src/components/analyzer/DetectionStudio.tsx', 'v4', true);
  const render = props => renderToStaticMarkup(React.createElement(DetectionStudio, props));
  const markup = render({ data: gallery, loading: false });
  for (const label of ['Original', 'Detection', 'Crop', 'Segmentation', 'Sample 1 of 15', '0.200 s',
    'source frame 6', '90.0%', 'Not detected', 'None returned', 'This image is unavailable']) {
    assert.ok(markup.includes(label), label);
  }
  assert.equal([...markup.matchAll(/aria-label="Sample \d+"/g)].length, 15);
  assert.match(markup, /max="15"/);
  assert.match(render({ loading: true }), /Preparing Detection Studio/);
  assert.match(render({ loading: false, error: 'Renderer unavailable' }), /role="alert">Renderer unavailable/);
});
