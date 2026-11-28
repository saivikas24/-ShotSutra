const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');
const { StaticRouter } = require('react-router');

function load(entry, mocks = {}) {
  const { text } = buildSync({
    entryPoints: [entry], platform: 'node', format: 'cjs', bundle: true, write: false,
    packages: 'external', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  }).outputFiles[0];
  const module = { exports: {} };
  new Function('module', 'exports', 'require', text)(module, module.exports, id => mocks[id] ?? require(id));
  return module.exports;
}

const env = { VITE_SUPABASE_URL: 'https://project.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example_placeholder' };
const { readAuthConfig } = load('src/auth/authConfig.ts');
const h = React.createElement;

test('Auth config defaults off and rejects unsafe origins and non-publishable keys', () => {
  assert.equal(readAuthConfig({}), null);
  assert.equal(readAuthConfig({ ...env, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example_placeholder' }), null);
  for (const url of ['http://project.example', 'https://account@project.example', 'https://project.example/rest', 'https://project.example/?x=y']) {
    assert.equal(readAuthConfig({ ...env, VITE_SUPABASE_URL: url }), null);
  }
  assert.equal(readAuthConfig({ ...env, VITE_SUPABASE_URL: 'http://localhost:54321' }).url, 'http://localhost:54321');
  assert.equal(readAuthConfig(env).emailRegistrationEnabled, false);
  assert.equal(readAuthConfig({ ...env, VITE_GOOGLE_SIGN_IN_ENABLED: 'true' }).googleEnabled, true);
});

test('Auth adapter delegates to Supabase and gates signup and Google independently', async () => {
  const calls = [];
  let listener;
  let otpFailure = null;
  const auth = {
    initialize: async () => ({ error: null }),
    getSession: async () => ({ data: { session: { user: { id: 'owner' }, access_token: 'access-placeholder', refresh_token: 'refresh-placeholder' } }, error: null }),
    setSession: async () => ({ data: {}, error: null }),
    onAuthStateChange: callback => {
      listener = callback;
      return { data: { subscription: { unsubscribe: () => calls.push('unsubscribe') } } };
    },
    signInWithPassword: async payload => (calls.push(['login', payload.email]), { data: { user: { id: 'owner' } }, error: null }),
    signUp: async payload => (calls.push(['register', payload.options.emailRedirectTo, payload.options.data]), { error: null }),
    verifyOtp: async payload => (calls.push(['verify-otp', payload.type, payload.email, payload.token]), { data: { user: { id: 'owner', user_metadata: payload.type === 'email' ? { display_name: 'Player' } : {} } }, error: otpFailure }),
    resend: async payload => (calls.push(['resend', payload.type, payload.email]), { error: null }),
    resetPasswordForEmail: async (email, options) => (calls.push(['recovery', email, options.redirectTo]), { error: null }),
    updateUser: async payload => (calls.push(['update-password', payload.password]), { error: null }),
    signInWithOAuth: async payload => (calls.push(['google', payload.provider, payload.options.redirectTo]), { error: null }),
    signOut: async payload => (calls.push(['logout', payload.scope]), { error: null }),
  };
  const { createSupabaseAuth } = load('src/auth/supabaseClient.ts', {
    '@supabase/supabase-js': { createClient: (_url, _key, options) => {
      assert.equal(options.auth.flowType, 'pkce');
      assert.equal(options.auth.persistSession, true);
      return { auth, from: table => {
        const query = {
          update: payload => (calls.push(['profile-update', payload.display_name]), query),
          eq: () => query,
          select: () => query,
          setHeader: async () => ({ error: null, data: [{ id: 'owner' }] }),
        };
        calls.push(['from', table]);
        return query;
      } };
    } },
  });
  const disabled = createSupabaseAuth(readAuthConfig(env));
  await assert.rejects(disabled.register('test@example.test', 'placeholder', 'Player'), /disabled/);
  await assert.rejects(disabled.signInWithGoogle(), /disabled/);
  const client = createSupabaseAuth(readAuthConfig({ ...env, VITE_GOOGLE_SIGN_IN_ENABLED: 'true', VITE_EMAIL_REGISTRATION_ENABLED: 'true' }));
  assert.equal((await client.getUser()).id, 'owner');
  otpFailure = new Error('expired code');
  await assert.rejects(client.verifyOtp('test@example.test', 'expired-placeholder', 'recovery'), /expired code/);
  otpFailure = null;
  let recovery = 0;
  const unsubscribe = client.subscribe((user, isCallback) => calls.push([user?.id ?? null, isCallback]), () => recovery++);
  listener('INITIAL_SESSION', null);
  listener('SIGNED_IN', { user: { id: 'new-owner' } });
  listener('PASSWORD_RECOVERY', { user: { id: 'owner' } });
  listener('SIGNED_OUT', null);
  unsubscribe();
  const previousWindow = global.window;
  global.window = { location: { origin: 'http://localhost:5173' } };
  try {
    await client.signIn('test@example.test', 'placeholder');
    await client.register('test@example.test', 'placeholder', 'Player');
    await client.verifyOtp('test@example.test', 'otp-placeholder', 'signup');
    await client.verifyOtp('test@example.test', 'recovery-placeholder', 'recovery');
    await client.resendConfirmation('test@example.test');
    await client.requestPasswordReset('test@example.test');
    await client.changePassword('current-placeholder', 'new-placeholder', 'owner', 'test@example.test');
    await client.updatePassword('recovery-placeholder');
    await client.signInWithGoogle();
    await client.signOut();
  } finally {
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
  assert.equal(recovery, 1);
  assert.deepEqual(calls.slice(1, 5), [['new-owner', true], ['owner', true], [null, false], 'unsubscribe']);
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'register' && call[1] === 'http://localhost:5173/auth/callback' && call[2].display_name === 'Player'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'verify-otp' && call[1] === 'email'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'verify-otp' && call[1] === 'recovery'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'profile-update' && call[1] === 'Player'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'google'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'logout'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'resend'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'recovery'));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'update-password'));
});

test('The route guard distinguishes loading, guest and account changes', () => {
  let state;
  const { ProtectedRoute } = load('src/auth/ProtectedRoute.tsx', {
    react: { ...React, useContext: () => state },
    'react-router': { ...require('react-router'), useLocation: () => ({ pathname: path }) },
  });
  let path = '/account';
  const child = h('p', null, 'Protected account');
  state = { status: 'loading', user: null };
  assert.match(renderToString(ProtectedRoute({ children: child })), /Checking your session/);
  for (path of ['/account', '/dashboard', '/history']) {
    for (const status of ['disabled', 'ready', 'error']) {
      state = { status, user: null };
      assert.equal(ProtectedRoute({ children: child }).props.to, `/login?returnTo=${encodeURIComponent(path)}`);
    }
  }
  for (const id of ['account-one', 'account-two']) {
    state = { status: 'ready', user: { id } };
    assert.equal(ProtectedRoute({ children: child }).key, id);
  }
});

test('Missing configuration keeps guest access and signup stays gated by default', () => {
  let state = { status: 'disabled', user: null };
  const { CredentialsPage } = load('src/pages/AuthPages.tsx', {
    react: { ...React, useContext: () => state },
  });
  const render = registration => renderToString(h(StaticRouter, null, h(CredentialsPage, { registration })));
  assert.match(render(false), /Accounts are unavailable/);
  assert.match(render(false), /href="\/analyzer"/);
  assert.doesNotMatch(render(false), /<form/);
  state = { status: 'ready', user: null, client: {}, emailRegistrationEnabled: false, googleEnabled: false };
  assert.match(render(true), /confirmation email delivery/);
  assert.doesNotMatch(render(true), /<form/);
  assert.match(render(false), /autocomplete="current-password"/i);
  assert.doesNotMatch(render(false), /Continue with Google/);
  state.googleEnabled = true;
  state.emailRegistrationEnabled = true;
  assert.match(render(false), /Continue with Google/);
  assert.match(render(true), /autocomplete="new-password"/i);
  assert.match(render(true), /Confirm password/);
  assert.match(render(true), /Display name/);
});

test('Email OTP screen accepts provider-sized codes and separates signup from recovery flow', () => {
  let state = { status: 'ready', user: null, client: {}, recoveryVerified: false };
  const router = {
    ...require('react-router'),
    useNavigate: () => () => {},
    useLocation: () => ({ pathname: '/verify-email', state: { email: 'player@example.test', purpose: 'recovery' } }),
  };
  const { EmailOtpPage } = load('src/pages/AuthPages.tsx', {
    react: { ...React, useContext: () => state, useEffect: () => {} },
    'react-router': router,
  });
  const markup = renderToString(h(StaticRouter, null, h(EmailOtpPage)));
  assert.match(markup, /Enter recovery code/);
  assert.match(markup, /autoComplete/);
  assert.match(markup, /one-time-code/);
  assert.doesNotMatch(markup, /maxlength=/i);
  assert.match(markup, /Resend code in 60s/);
});

test('Recovery and signup settings screens reject unverified sessions and expose accessible password forms', () => {
  let state = { status: 'ready', user: { id: 'existing' }, client: {}, recoveryVerified: false };
  const { ResetPasswordPage, ForgotPasswordPage } = load('src/pages/AuthPages.tsx', { react: { ...React, useContext: () => state } });
  const render = Component => renderToString(h(StaticRouter, null, h(Component)));
  assert.match(render(ResetPasswordPage), /invalid, expired/);
  state = { ...state, recoveryVerified: true };
  assert.match(render(ResetPasswordPage), /New password/);
  state = { status: 'ready', user: null, client: { requestPasswordReset() {} } };
  assert.match(render(ForgotPasswordPage), /type="email"/);
});

test('Return destinations are allow-listed and callback does not accept an ordinary session', () => {
  const { returnAfterLogin } = load('src/auth/authRoutes.ts');
  assert.equal(returnAfterLogin('?returnTo=https%3A%2F%2Fevil.example'), '/account');
  assert.equal(returnAfterLogin('?returnTo=%2Fdashboard'), '/dashboard');
  let state = { status: 'ready', user: { id: 'ordinary-session' }, recoveryVerified: false, callbackVerified: false };
  const { AuthCallbackPage } = load('src/pages/AuthPages.tsx', {
    react: { ...React, useContext: () => state, useEffect: () => {} },
    'react-router': { ...require('react-router'), useLocation: () => ({ search: '', hash: '', pathname: '/auth/callback' }) },
  });
  const markup = renderToString(h(StaticRouter, null, h(AuthCallbackPage)));
  assert.match(markup, /could not complete/);
  assert.doesNotMatch(markup, /Protected account/);
});

test('Auth context subscribes before session initialization and retains the recovery event through the session race', async () => {
  let effect;
  let current;
  const states = [];
  const fakeReact = {
    createContext: value => ({ Provider: 'Provider', value }),
    useContext: context => context.value,
    useState: initial => [current ?? (current = typeof initial === 'function' ? initial() : initial), update => {
      current = typeof update === 'function' ? update(current) : update; states.push(current);
    }],
    useEffect: callback => { effect = callback; },
  };
  const config = { url: 'https://project.example', key: 'sb_publishable_placeholder', googleEnabled: false, emailRegistrationEnabled: false };
  const client = {
    subscribe: (onUser, onRecovery) => {
      order.push('subscribe');
      client.listeners = { onUser, onRecovery };
      return () => {};
    },
    getUser: async () => {
      order.push('initialize');
      client.listeners.onRecovery();
      client.listeners.onUser({ id: 'owner' }, false);
      return { id: 'owner' };
    },
  };
  const order = [];
  const { AuthProvider } = load('src/auth/AuthContext.tsx', { react: fakeReact });
  AuthProvider({ children: null, config, loadClient: async () => { order.push('client'); return client; } });
  const cleanup = effect();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['client', 'subscribe', 'initialize']);
  assert.equal(current.recoveryVerified, true);
  assert.equal(current.callbackVerified, true);
  assert.equal(current.user.id, 'owner');
  cleanup();
});
