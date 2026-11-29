const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');

function load(path) {
  const { text } = buildSync({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0];
  const module = { exports: {} };
  new Function('module', 'exports', text)(module, module.exports);
  return module.exports;
}

const { validateVideoFile, validateVideoMetadata } = load('src/utils/videoValidation.ts');
const { formatBytes, MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_MB } = load('src/utils/formatters.ts');

test('Upload size stays at 52,428,800 bytes and uses decimal MB', () => {
  assert.equal(MAX_FILE_SIZE_BYTES, 52_428_800);
  assert.equal(MAX_FILE_SIZE_MB, 52.4288);
  assert.equal(formatBytes(1_200_000), '1.2 MB');
  assert.equal(validateVideoFile({ name: 'clip.mp4', size: MAX_FILE_SIZE_BYTES }), null);
  assert.deepEqual(validateVideoFile({ name: 'clip.mp4', size: MAX_FILE_SIZE_BYTES + 1 }), {
    type: 'SIZE', message: 'File size exceeds the 52.4288 MB limit.',
  });
  assert.equal(validateVideoFile(new File(['data'], 'clip.txt')).type, 'FORMAT');
  assert.equal(validateVideoFile(new File([], 'clip.avi')).type, 'CORRUPT');
});

test('The resolution limit accepts either orientation and rejects oversized frames', () => {
  for (const [width, height] of [[1280, 720], [720, 1280], [1920, 1080], [1080, 1920]]) {
    assert.equal(validateVideoMetadata({ duration: 8, width, height }), null);
  }
  for (const [width, height] of [[3840, 2160], [720, 1921], [1081, 1081], [0, 720]]) {
    assert.equal(validateVideoMetadata({ duration: 8, width, height }).type, 'RESOLUTION');
  }
});

test('The duration limit includes 20 seconds with millisecond metadata tolerance', () => {
  for (const duration of [20, 20.0005]) {
    assert.equal(validateVideoMetadata({ duration, width: 720, height: 1280 }), null);
  }
  for (const duration of [20.002, 20.04]) {
    assert.equal(validateVideoMetadata({ duration, width: 720, height: 1280 }).type, 'DURATION');
  }
});
