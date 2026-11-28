import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from './AuthContext';
import { signInPath } from './authRoutes';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const { pathname } = useLocation();
  if (status === 'loading') return <p role="status" className="supporting-text">Checking your session…</p>;
  if (status !== 'ready' || !user) return <Navigate to={signInPath(pathname)} replace />;
  return <div key={user.id} className="w-full">{children}</div>;
}
