import { Link } from 'react-router';
import { HomeHero } from '../components/home/HomeHero';
import { homePhotos } from '../components/home/homePhotos';
import { learningHubRoute, publicRoutes } from '../routes/publicRoutes';
import '../styles/home.css';

const features = [
  { name: 'Pull', slug: 'pull', photo: homePhotos.pull, family: 'Leg-side shots', description: 'Meet the short ball with a cross-batted stroke toward the leg side.' },
  { name: 'Defensive', slug: 'defensive', photo: homePhotos.defensive, family: 'Defence', description: 'Keep the ball close with a straight bat and a controlled block.' },
  { name: 'Straight Drive', slug: 'straight-drive', photo: homePhotos.straightDrive, family: 'Drives', description: 'Play back down the ground with the full face of the bat.' },
];

export function HomePage() {
  return <div className="home-page">
    <HomeHero />
    <section className="home-playbook" aria-labelledby="home-shots-heading">
      <div className="section-heading"><div><p className="overline">Shot Library</p><h2 className="section-title" id="home-shots-heading">Inside the playbook</h2></div>
        <Link className="text-link" to={publicRoutes.library.path}>Browse all 15 shots</Link></div>
      <div className="feature-shots">{features.map(({ name, slug, photo, family, description }) =>
        <article key={slug} className={'feature-shot feature-shot--' + slug}>
          <Link to={`${publicRoutes.library.path}/${slug}`} aria-label={`Read the ${name} shot guide`}>
            <div className="feature-shot__photo"><img src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} loading="lazy" /></div>
            <div className="feature-shot__text"><p>{family}</p><h3>{name}</h3><span>{description}</span></div>
          </Link>
        </article>)}</div>
    </section>
    <section className="home-learning" aria-labelledby="home-learning-title">
      <img src={homePhotos.tendulkar.src} alt={homePhotos.tendulkar.alt} width={homePhotos.tendulkar.width} height={homePhotos.tendulkar.height} loading="lazy" />
      <div><h2 className="section-title" id="home-learning-title">Learn the game</h2>
        <p>Build your batting fundamentals, read the field and choose equipment that fits.</p>
        <Link className="text-link" to={learningHubRoute.path}>Explore the Cricket Learning Hub</Link></div>
    </section>
    <details className="photo-credits" id="photo-credits"><summary>Photo credits</summary>
      <p>Wikimedia Commons photographs appear for editorial and educational use. Featured players and teams have no implied affiliation with ShotSutra.</p>
      <ul>{Object.values(homePhotos).map(photo => <li key={photo.id}><cite><a href={photo.source}>{photo.title}</a></cite> · {photo.author} · <a href={photo.licenseUrl}>{photo.license}</a> · {photo.changes} Images are cropped to fit the page.</li>)}</ul>
    </details>
  </div>;
}
