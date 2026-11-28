import { useState } from 'react';
import type { YouTubeTutorial } from '../../data/cricketShots';
import { getYouTubeTutorialLinks } from '../../utils/youtube';

export function YouTubeTutorialEmbed({ tutorial }: { tutorial: YouTubeTutorial }) {
  const [loaded, setLoaded] = useState(false);
  const links = getYouTubeTutorialLinks(tutorial);
  if (!links) return null;
  const { watch: watchUrl, embed: embedUrl, chapterTime } = links;

  return (
    <section className="guide-tutorial space-y-3" aria-label="Video tutorial">
      <p className="overline">Video tutorial</p>
      <h2 className="section-title">{tutorial.title}</h2>
      <p className="supporting-text">{tutorial.creator}</p>
      {tutorial.lesson && (
        <p className="supporting-text">{tutorial.lesson}{chapterTime && ` · Starts at ${chapterTime}`}</p>
      )}
      {loaded ? (
        <iframe className="aspect-video min-h-[200px] w-full rounded-lg" title={tutorial.title}
          src={embedUrl}
          referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      ) : (
        <button type="button" className="app-button app-button--secondary" onClick={() => setLoaded(true)}>
          Load YouTube tutorial
        </button>
      )}
      <a href={watchUrl} target="_blank" rel="noopener noreferrer"
        className="text-link">Watch on YouTube</a>
    </section>
  );
}
