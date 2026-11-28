import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Link, NavLink } from 'react-router';
import { authRoutes } from '../../auth/authRoutes';
import { publicRoutes } from '../../routes/publicRoutes';

const tabs = [authRoutes.dashboard, authRoutes.history, authRoutes.account];
const labels = ['Overview', 'History', 'Settings'];

export function PersonalArea({ title, children }: { title: string; children: ReactNode }) {
  return <div className="personal-area">
    <header className="personal-heading">
      <div><p className="overline">Personal workspace</p><h1 className="page-title">{title}</h1></div>
      <Link to={publicRoutes.analyzer.path} className="app-button app-button--primary"><Plus size={17} aria-hidden="true" />New Analysis</Link>
    </header>
    <nav className="personal-nav" aria-label="Personal area">
      {tabs.map(({ path }, i) => <NavLink key={path} to={path} end>{labels[i]}</NavLink>)}
    </nav>
    {children}
  </div>;
}
