export interface AuthEnvironment {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_GOOGLE_SIGN_IN_ENABLED?: string;
  VITE_EMAIL_REGISTRATION_ENABLED?: string;
}

export function readAuthConfig(env: AuthEnvironment) {
  const rawUrl = env.VITE_SUPABASE_URL?.trim();
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!rawUrl || !key || !/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key)) return null;
  try {
    const url = new URL(rawUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return {
      url: url.origin, key,
      googleEnabled: env.VITE_GOOGLE_SIGN_IN_ENABLED === 'true',
      emailRegistrationEnabled: env.VITE_EMAIL_REGISTRATION_ENABLED === 'true',
    };
  } catch {
    return null;
  }
}

export type AuthConfig = NonNullable<ReturnType<typeof readAuthConfig>>;
