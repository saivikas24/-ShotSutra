import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthClient, AuthUser } from './authClient';
import { readAuthConfig, type AuthConfig } from './authConfig';

export interface AuthState {
  status: 'disabled' | 'loading' | 'ready' | 'error';
  user: AuthUser | null;
  client: AuthClient | null;
  googleEnabled: boolean;
  emailRegistrationEnabled: boolean;
  recoveryVerified: boolean;
  callbackVerified: boolean;
}

const blank: AuthState = { status: 'disabled', user: null, client: null, googleEnabled: false, emailRegistrationEnabled: false, recoveryVerified: false, callbackVerified: false };
const AuthContext = createContext<AuthState>(blank);
const defaultConfig = readAuthConfig(import.meta.env ?? {});
let clientPromise: Promise<AuthClient> | undefined;

function loadDefaultClient(config: AuthConfig) {
  clientPromise ??= import('./supabaseClient').then(module => module.createSupabaseAuth(config));
  return clientPromise;
}

export function AuthProvider({ children, config = defaultConfig, loadClient = loadDefaultClient }: {
  children: ReactNode;
  config?: AuthConfig | null;
  loadClient?: (config: AuthConfig) => Promise<AuthClient>;
}) {
  const [state, setState] = useState<AuthState>(() => config ? { ...blank, status: 'loading' } : blank);

  useEffect(() => {
    if (!config) {
      setState(blank);
      return;
    }
    const settings = config;
    let active = true;
    let changed = false;
    let recoveryDetected = false;
    let unsubscribe: (() => void) | undefined;
    const publish = (client: AuthClient, user: AuthUser | null, recoveryVerified = false) => {
      if (active) setState({
        status: 'ready', client, user: user ? { id: user.id, email: user.email, displayName: user.displayName } : null,
        googleEnabled: settings.googleEnabled, emailRegistrationEnabled: settings.emailRegistrationEnabled,
        recoveryVerified, callbackVerified: false,
      });
    };
    async function initialize(settings: AuthConfig) {
      try {
        const client = await loadClient(settings);
        if (!active) return;
        unsubscribe = client.subscribe((user, callbackVerified) => {
          changed = true;
          setState(previous => ({ ...previous, status: 'ready', client, user: user ? { id: user.id, email: user.email, displayName: user.displayName } : null,
            googleEnabled: settings.googleEnabled, emailRegistrationEnabled: settings.emailRegistrationEnabled,
            callbackVerified: previous.callbackVerified || callbackVerified }));
        }, () => {
          recoveryDetected = true;
          setState(previous => ({ ...previous, recoveryVerified: true, callbackVerified: true }));
        });
        const user = await client.getUser();
        if (!changed) publish(client, user, recoveryDetected);
      } catch {
        if (active && !changed) setState({ ...blank, status: 'error' });
      }
    }
    setState({ ...blank, status: 'loading' });
    void initialize(settings);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [config, loadClient]);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
