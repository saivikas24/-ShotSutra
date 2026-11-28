import { ChevronDown, Menu, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { learningHubRoute, publicRoutes } from '../../routes/publicRoutes';
import { authRoutes } from '../../auth/authRoutes';
import { useAuth } from '../../auth/AuthContext';
import { Brand } from './Brand';
import { PageContainer } from './PageContainer';
import { SignOut } from './SignOut';

function AccountNavigation() {
  const { user, status, emailRegistrationEnabled } = useAuth();
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const menu = disclosure.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  if (!user) return <div className="account-links">
    <Link className="app-button app-button--primary header-sign-in" to={authRoutes.login.path}>Sign in</Link>
    {status === 'ready' && emailRegistrationEnabled && <Link className="text-link header-register" to={authRoutes.register.path}>Create account</Link>}
  </div>;
  return <details className="profile-menu" ref={disclosure}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
    <summary className="account-trigger"><UserRound size={16} aria-hidden="true" /> Profile <ChevronDown size={14} aria-hidden="true" /></summary>
    <div className="profile-menu__items">
      <NavLink to={authRoutes.dashboard.path}>My Dashboard</NavLink>
      <NavLink to={authRoutes.history.path}>Analysis History</NavLink>
      <NavLink to={authRoutes.account.path}>Settings</NavLink>
      <SignOut className="profile-menu__logout" />
    </div>
  </details>;
}

export function Header() {
  const { key } = useLocation();
  const { user } = useAuth();
  const [openOnLocation, setOpenOnLocation] = useState<string | null>(null);
  const open = openOnLocation === key;
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { setOpenOnLocation(null); }, [key]);

  return <header className="shell-header" onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpenOnLocation(null); toggle.current?.focus(); }
  }}>
    <PageContainer className="shell-header__inner">
      <Brand />
      <nav id="primary-navigation" className="primary-nav" aria-label="Primary" data-open={open}>
        {[publicRoutes.home, publicRoutes.analyzer, publicRoutes.library, learningHubRoute, publicRoutes.technology, publicRoutes.about].map(({ path, label }) =>
          <NavLink key={path} to={path} end={path !== publicRoutes.library.path}
            onClick={() => setOpenOnLocation(null)}>{label}</NavLink>)}
      </nav>
      <div className="shell-header__actions">
        <AccountNavigation key={`${key}-${user?.id ?? 'guest'}`} />
        <button ref={toggle} type="button" className="nav-toggle" aria-label={open ? 'Close navigation' : 'Open navigation'}
          aria-controls="primary-navigation" aria-expanded={open} onClick={() => setOpenOnLocation(open ? null : key)}>
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
      </div>
    </PageContainer>
  </header>;
}