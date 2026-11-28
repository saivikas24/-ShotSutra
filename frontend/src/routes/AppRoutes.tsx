import { lazy, Suspense, useEffect, useRef } from 'react';
import { matchPath, Route, Routes, useLocation } from 'react-router';
import { HomePage } from '../pages/HomePage';
import { AboutPage, NotFoundPage, TechnologyPage } from '../pages/PublicPages';
import { learningHubRoute, publicRoutes } from './publicRoutes';
import { findShot } from '../data/cricketShots';
import { authRoutes } from '../auth/authRoutes';
import { ProtectedRoute } from '../auth/ProtectedRoute';

const AnalyzerPage = lazy(async () => {
  const page = await import('../pages/AnalyzerPage');
  return { default: page.AnalyzerRoute };
});
const ShotLibraryPage = lazy(() => import('../pages/ShotLibraryPage').then(page => ({ default: page.ShotLibraryPage })));
const ShotDetailPage = lazy(() => import('../pages/ShotLibraryPage').then(page => ({ default: page.ShotDetailPage })));
const LearningHubPage = lazy(() => import('../pages/LearningHubPage').then(page => ({ default: page.LearningHubPage })));
const shotDetailPath = `${publicRoutes.library.path}/:slug`;
const LoginPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.CredentialsPage })));
const ForgotPasswordPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.ForgotPasswordPage })));
const EmailOtpPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.EmailOtpPage })));
const ResetPasswordPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.ResetPasswordPage })));
const AuthCallbackPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.AuthCallbackPage })));
const AccountPage = lazy(() => import('../pages/AuthPages').then(module => ({ default: module.AccountPage })));
const DashboardPage = lazy(() => import('../pages/DashboardPages').then(module => ({ default: module.DashboardPage })));
const HistoryPage = lazy(() => import('../pages/DashboardPages').then(module => ({ default: module.HistoryPage })));

export function AppRoutes() {
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);

  useEffect(() => {
    const route = [...Object.values(publicRoutes), learningHubRoute, ...Object.values(authRoutes)].find(({ path }) => matchPath(path, pathname));
    const detail = matchPath(shotDetailPath, pathname);
    const title = detail ? findShot(detail.params.slug)?.name ?? 'Shot guide not found' : route?.label ?? 'Page not found';
    document.title = `${title} | ShotSutra`;
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      window.scrollTo(0, 0);
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }
  }, [pathname]);

  // On a static host, serve index.html for public deep links and route /api/* to FastAPI.
  return (
    <Suspense fallback={<p className="supporting-text" role="status">Loading page…</p>}>
      <Routes>
        <Route path={publicRoutes.home.path} element={<HomePage />} />
        <Route path={publicRoutes.analyzer.path} element={<AnalyzerPage />} />
        <Route path={publicRoutes.library.path} element={<ShotLibraryPage />} />
        <Route path={shotDetailPath} element={<ShotDetailPage />} />
        <Route path={learningHubRoute.path} element={<LearningHubPage />} />
        <Route path={publicRoutes.technology.path} element={<TechnologyPage />} />
        <Route path={publicRoutes.about.path} element={<AboutPage />} />
        <Route path={authRoutes.login.path} element={<LoginPage key="login" />} />
        <Route path={authRoutes.register.path} element={<LoginPage key="register" registration />} />
        <Route path={authRoutes.forgotPassword.path} element={<ForgotPasswordPage />} />
        <Route path={authRoutes.verifyEmail.path} element={<EmailOtpPage />} />
        <Route path={authRoutes.resetPassword.path} element={<ResetPasswordPage />} />
        <Route path={authRoutes.callback.path} element={<AuthCallbackPage />} />
        <Route path={authRoutes.account.path} element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
        <Route path={authRoutes.dashboard.path} element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
        <Route path={authRoutes.history.path} element={<ProtectedRoute><HistoryPage /></ProtectedRoute>} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
