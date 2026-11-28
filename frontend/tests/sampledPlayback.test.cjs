const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const test = require('node:test');

const { text } = buildSync({
  entryPoints: ['src/components/analyzer/sampledPlayback.ts'],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0];
const bundled = { exports: {} };
new Function('module', 'exports', text)(bundled, bundled.exports);
const { nearestSampleIndex, seekPlayback, followSampledPlayback } = bundled.exports;

for (const count of [15, 16]) {
  test(`${count}-sample playback follows seek, pause, restart, and repeated timestamps`, () => {
    const frames = Array.from({ length: count }, (_, index) => ({
      estimated_timestamp_s: index === 5 ? 2 : index / 2,
    }));
    const video = Object.assign(new EventTarget(), {
      duration: 10, readyState: 0, currentTime: 0, paused: true, ended: false, seeking: false,
    });
    const targets = [];
    const callbacks = new Map();
    let serial = 0;
    global.window = {
      requestAnimationFrame(fn) { callbacks.set(++serial, fn); return serial; },
      cancelAnimationFrame(id) { callbacks.delete(id); },
    };
    let preferred = 5;
    const unfollow = followSampledPlayback(video, frames, index => targets.push(index), () => preferred);
    try {
      assert.deepEqual(targets, []);
      assert.equal(seekPlayback(video, 2), false);
      video.readyState = 1;
      assert.equal(seekPlayback(video, frames[5].estimated_timestamp_s), true);
      video.dispatchEvent(new Event('loadedmetadata'));
      assert.equal(targets.at(-1), 5);
      assert.equal(nearestSampleIndex(frames, 2), 4);
      assert.equal(nearestSampleIndex(frames, 1.75, 5), 3);
      video.paused = false;
      video.dispatchEvent(new Event('playing'));
      assert.equal(callbacks.size, 1);
      video.currentTime = 3.5;
      const [id, tick] = callbacks.entries().next().value;
      callbacks.delete(id);
      tick();
      assert.equal(targets.at(-1), 7);
      video.paused = true;
      video.dispatchEvent(new Event('pause'));
      assert.equal(callbacks.size, 0);
      preferred = undefined;
      seekPlayback(video, 100);
      video.dispatchEvent(new Event('seeked'));
      assert.equal(video.currentTime, 10);
      assert.equal(targets.at(-1), count - 1);
      seekPlayback(video, -1);
      video.dispatchEvent(new Event('seeked'));
      assert.equal(targets.at(-1), 0);
      video.paused = false;
      video.dispatchEvent(new Event('playing'));
      assert.equal(callbacks.size, 1);
      unfollow();
      assert.equal(callbacks.size, 0);
      video.currentTime = 4;
      video.dispatchEvent(new Event('timeupdate'));
      assert.equal(targets.at(-1), 0);
    } finally {
      unfollow();
      delete global.window;
    }
  });
}
