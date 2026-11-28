import type { YouTubeTutorial } from '../data/cricketShots';

export function getYouTubeTutorialLinks({ videoId, startSeconds }: YouTubeTutorial) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  const start = startSeconds !== undefined && Number.isSafeInteger(startSeconds) && startSeconds > 0 ? startSeconds : 0;
  return {
    watch: `https://www.youtube.com/watch?v=${videoId}${start ? `&t=${start}s` : ''}`,
    embed: `https://www.youtube-nocookie.com/embed/${videoId}${start ? `?start=${start}` : ''}`,
    chapterTime: start ? `${Math.floor(start / 60)}:${String(start % 60).padStart(2, '0')}` : '',
  };
}
