export const authRoutes = {
  login: { path: '/login', label: 'Sign in' },
  register: { path: '/register', label: 'Create account' },
  callback: { path: '/auth/callback', label: 'Complete sign-in' },
  forgotPassword: { path: '/forgot-password', label: 'Forgot password' },
  resetPassword: { path: '/reset-password', label: 'Reset password' },
  verifyEmail: { path: '/verify-email', label: 'Verify email' },
  account: { path: '/account', label: 'Account' },
  dashboard: { path: '/dashboard', label: 'Dashboard' },
  history: { path: '/history', label: 'Analysis history' },
};

const destinations = new Set(['/analyzer', '/account', '/dashboard', '/history']);

export function returnAfterLogin(search: string) {
  const target = new URLSearchParams(search).get('returnTo');
  return target && destinations.has(target) ? target : authRoutes.account.path;
}

export function signInPath(path: string) {
  return `${authRoutes.login.path}?${new URLSearchParams({ returnTo: path })}`;
}
