import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { publicRoutes } from '../../routes/publicRoutes';
import { homePhotos } from './homePhotos';

export function HomeHero() {
  const photo = homePhotos.kohli;
  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero__layout">
        <div className="home-hero__copy">
          <p className="overline">Cricket video analysis</p>
          <h1 id="home-hero-title">Every Shot<br />Has a <em>Story.</em></h1>
          <p>Bring a batting clip. Find the shot, study the frames and learn what makes the stroke.</p>
          <div className="home-actions">
            <Link to={publicRoutes.analyzer.path} className="app-button app-button--primary">Open Shot Analyzer <ArrowRight size={17} aria-hidden="true" /></Link>
            <Link to={publicRoutes.library.path} className="text-link">Explore Shot Library</Link>
          </div>
        </div>
        <figure className="home-hero__media">
          <img src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} />
          <figcaption>{photo.caption} <a href="#photo-credits">Credits</a></figcaption>
        </figure>
      </div>
    </section>
  );
}
