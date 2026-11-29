const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');

for (const [version, count] of [['v3', 16], ['v4', 15]]) {
  test(`${version.toUpperCase()} AI Vision validates the configured endpoint and frame count`, async t => {
    const { text } = buildSync({
      entryPoints: ['src/services/api.ts'], bundle: true, write: false, format: 'cjs', platform: 'node',
      define: { 'import.meta.env.VITE_SHOTSUTRA_MODEL_VERSION': JSON.stringify(version) },
    }).outputFiles[0];
    const bundled = { exports: {} };
    new Function('module', 'exports', text)(bundled, bundled.exports);
    const controller = new AbortController();
    const video = new File(['clip'], 'clip.avi');
    const predicted = { class_index: 0, class_name: 'Cover Drive', score: 0.7 };
    const envelope = Buffer.from([255, 216, 255, 0, 255, 217]).toString('base64');
    const frames = Array.from({ length: count }, (_, index) => ({
      sample_index: index, source_frame_index: 3, estimated_timestamp_s: 0.1,
      original_width: 32, original_height: 24, image_width: 32, image_height: 24,
      original_jpeg_base64: envelope, overlay_jpeg_base64: envelope,
      ...(version === 'v4' && { retained_index: 0, crop_xyxy: [2, 2, 30, 20] }),
      ...(version === 'v4' && {
        crop_preview: { width: 28, height: 18, original_jpeg_base64: envelope, overlay_jpeg_base64: envelope },
        attribution: { raw_peak: 0.001, raw_mean: 0.0001, positive_cell_fraction: 0.2,
          clip_relative_peak: 0.8, clip_relative_mean: 0.08, original_signed_mean: -0.0001,
          flipped_signed_mean: 0.0001, original_max_abs: 0.001, flipped_max_abs: 0.0003 },
      }),
    }));
    let response = {
      predicted, explained: predicted, processing_time_ms: 200, device: 'cpu', checkpoint_epoch: 7,
      normalization: 'clip_wide_post_relu_min_max', map_status: 'varied', colormap: 'inferno',
      max_overlay_opacity: 0.65, frames,
      ...(version === 'v4' && {
        model_version: 'v4', checkpoint_epoch: 20, attribution_ms: 100, prediction_precision: 'cpu_fp32',
        attribution_precision: 'cpu_fp32', target: 'mean_original_flip_probability', nominal_fps: 30,
        timestamp_basis: 'zero_based_source_frame_index / nominal_fps',
        gradient_max_abs: [0.001, 0.002], score_max_abs_difference: 0,
        feature_shape: [1280, 7, 7],
      }),
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(url, version === 'v4' ? '/api/v4/explain' : '/api/explain');
      assert.equal(options.headers.Authorization, 'Bearer fixture');
    assert.equal(options.signal, controller.signal);
      assert.equal(options.body.get('video').name, video.name);
      return Response.json(response);
    });
    const request = () => bundled.exports.explainVideo(video, controller.signal, async () => 'Bearer fixture');
    assert.equal((await request()).frames.length, count);
    response = { ...response, frames: frames.map(frame => ({ ...frame, original_width: 720, original_height: 1280 })) };
    assert.equal((await request()).frames[0].original_height, 1280);
    response = { ...response, frames };
    if (version === 'v4') {
      response = { ...response, frames: [{ ...frames[0], attribution: { ...frames[0].attribution, clip_relative_peak: 2 } }, ...frames.slice(1)] };
      await assert.rejects(request(), /invalid AI Vision response/);
      response = { ...response, frames };
      response = { ...response, gradient_max_abs: [0, 0.001] };
      await assert.rejects(request(), /invalid AI Vision response/);
      response = { ...response, gradient_max_abs: [0.001, 0.002] };
    }
    response = { ...response, frames: frames.slice(1) };
    await assert.rejects(request(), /invalid AI Vision response/);
  });
}
