import { Link } from 'react-router';
import { learningHubRoute, publicRoutes } from '../../routes/publicRoutes';
import { PageContainer } from './PageContainer';
import { useAuth } from '../../auth/AuthContext';
import { authRoutes } from '../../auth/authRoutes';
import { Brand } from './Brand';

export function Footer() {
  const { user } = useAuth();
  const account = user ? authRoutes.dashboard : authRoutes.login;
  return <footer className="shell-footer">
    <PageContainer className="shell-footer__inner">
      <div className="footer-identity"><Brand /><p>Cricket shot analysis and coaching guides.</p></div>
      <nav aria-label="Footer">
        <Link to={publicRoutes.library.path}>Shot Library</Link>
        <Link to={learningHubRoute.path}>Cricket Learning Hub</Link>
        <Link to={publicRoutes.about.path}>About</Link>
        <Link to={account.path}>{account.label}</Link>
      </nav>
      <div className="footer-credits">
        <p>Developed by Saieswar, Saivikas, Deviswar Manikanta.</p>
        <p>Special thanks to Prof. <a href="https://www.saiuniversity.edu.in/saiu-faculties/dr.-krishna-kant-singh">Dr. Krishna Kant Singh</a>, Sai University, for encouraging practical, project-based learning.</p>
      </div>
    </PageContainer>
  </footer>;
}
