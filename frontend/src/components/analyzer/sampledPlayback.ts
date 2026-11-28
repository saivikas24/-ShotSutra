import type { ExplainedFrame } from '../../types/explanation';

type TimestampedSample = Pick<ExplainedFrame, 'estimated_timestamp_s'>;

export function seekPlayback(video: HTMLVideoElement, time: number): boolean {
  if (video.readyState < 1 || !Number.isFinite(video.duration) ||
      video.duration <= 0 || !Number.isFinite(time)) return false;
  video.currentTime = Math.min(video.duration, Math.max(0, time));
  return true;
}

export function nearestSampleIndex(samples: readonly TimestampedSample[], time: number, preferred?: number): number {
  if (!Number.isFinite(time)) return 0;
  let nearest = 0;
  let distance = Infinity;
  samples.forEach((sample, index) => {
    const delta = Math.abs(time - sample.estimated_timestamp_s);
    // Automatic ties keep the first sample in API order.
    if (delta < distance) {
      nearest = index;
      distance = delta;
    }
  });
  // A deliberate selection wins only among samples of the same timestamp.
  const preferredFrame = preferred === undefined ? undefined : samples[preferred];
  if (preferred !== undefined && preferredFrame &&
      preferredFrame.estimated_timestamp_s === samples[nearest].estimated_timestamp_s) return preferred;
  return nearest;
}

export function followSampledPlayback(
  video: HTMLVideoElement,
  samples: readonly TimestampedSample[],
  onSample: (index: number) => void,
  preferredSample?: () => number | undefined,
): () => void {
  let scheduled: number | undefined;
  let active = true;
  let previous: number | undefined;
  const sync = () => {
    if (!active || video.readyState < 1) return;
    const index = nearestSampleIndex(samples, video.currentTime, preferredSample?.());
    if (index !== previous) {
      previous = index;
      onSample(index);
    }
  };
  const cancelTick = () => {
    if (scheduled !== undefined) window.cancelAnimationFrame(scheduled);
    scheduled = undefined;
  };
  const tick = () => {
    scheduled = undefined;
    sync();
    if (active && !video.paused && !video.ended && !video.seeking) {
      scheduled = window.requestAnimationFrame(tick);
    }
  };
  const start = () => {
    cancelTick();
    tick();
  };
  const stop = () => {
    cancelTick();
    sync();
  };
  const listeners = {
    loadedmetadata: sync, timeupdate: sync, seeking: stop, seeked: start,
    playing: start, waiting: stop, pause: stop, ended: stop,
  };
  for (const [event, handler] of Object.entries(listeners)) video.addEventListener(event, handler);
  start();
  return () => {
    active = false;
    cancelTick();
    for (const [event, handler] of Object.entries(listeners)) video.removeEventListener(event, handler);
  };
}
