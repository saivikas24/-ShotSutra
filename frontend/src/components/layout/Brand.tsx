import { Link } from 'react-router';

export function Brand() {
  return <Link className="brand" to="/" aria-label="ShotSutra home">
    <img src="/shotsutra-logo.png" alt="ShotSutra" />
  </Link>;
}
