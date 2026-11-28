import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { authRoutes, returnAfterLogin } from '../auth/authRoutes';
import { publicRoutes } from '../routes/publicRoutes';
import { PersonalArea } from '../components/layout/PersonalArea';

import { SignOut } from '../components/layout/SignOut';

const input = 'control';

function AuthPanel({ title, children }: { title: string; children: ReactNode }) {
  return <div className="auth-spread">
    <section className="auth-form">
      <p className="overline">Personal workspace</p><h1 className="page-title">{title}</h1>
      <p className="supporting-text">Keep the shots you choose to save in your own analysis history.</p>
      {children}
      <div className="auth-guest"><Link className="text-link" to={publicRoutes.analyzer.path}>Continue as guest</Link></div>
    </section>
    <figure className="auth-archive"><div role="img" aria-label="Victor Trumper stepping out of the crease, photographed circa 1905" />
      <figcaption><span>Victor Trumper at the crease, c. 1905</span><a href="https://commons.wikimedia.org/wiki/File:Victor_Trumper_Drive.jpg">George Beldam · Public domain</a></figcaption>
    </figure>
  </div>;
}

export function CredentialsPage({ registration = false }: { registration?: boolean }) {
  const auth = useAuth();
  const { search } = useLocation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const [showPasswords, setShowPasswords] = useState(false);
  const title = registration ? 'Create an account' : 'Sign in';
  if (auth.user) return <Navigate to={returnAfterLogin(search)} replace />;

  const available = auth.status === 'ready' && auth.client !== null;
  const formEnabled = available && (!registration || auth.emailRegistrationEnabled);
  async function perform(operation: () => Promise<void>, failure: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      await operation();
    } catch {
      setFailed(true);
      setMessage(failure);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formEnabled || !auth.client || busy) return;
    const client = auth.client;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const email = String(fields.get('email') ?? '').trim();
    const displayName = String(fields.get('displayName') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const confirmation = String(fields.get('confirmPassword') ?? '');
    if (registration && password !== confirmation) {
      setFailed(true); setMessage('Passwords do not match.'); return;
    }
    if (registration && (!displayName || displayName.length > 80)) {
      setFailed(true); setMessage('Enter a display name using 1 to 80 characters.'); return;
    }
    const passwordField = form.elements.namedItem('password');
    if (passwordField instanceof HTMLInputElement) passwordField.value = '';
    const confirmField = form.elements.namedItem('confirmPassword');
    if (confirmField instanceof HTMLInputElement) confirmField.value = '';
    void perform(async () => {
      if (registration) {
        await client.register(email, password, displayName);
        navigate(authRoutes.verifyEmail.path, { state: { email, purpose: 'signup' } });
      } else {
        await client.signIn(email, password);
      }
    }, registration ? 'Registration could not be completed. Try again later.' : 'Sign-in failed. Check your details or try again later.');
  }

  return <AuthPanel title={title}>
    {auth.status === 'disabled' && <p className="supporting-text">Accounts are unavailable on this instance.</p>}
    {auth.status === 'loading' && <p role="status">Checking your session…</p>}
    {auth.status === 'error' && <p role="alert">Account access could not be initialized. Reload the page to retry.</p>}
    {available && registration && !auth.emailRegistrationEnabled &&
      <p className="supporting-text">Email registration is unavailable until confirmation email delivery is configured.</p>}
    {formEnabled && <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="space-y-4">
        {registration && <label className="grid gap-1 text-sm">Display name<input className={input} name="displayName" type="text" autoComplete="name" maxLength={80} required /></label>}
        <label className="grid gap-1 text-sm">Email<input className={input} name="email" type="email" autoComplete="email" required /></label>
        <div className="auth-password-field">
          <div className="auth-password-heading">
            <label htmlFor="auth-password">Password</label>
            {!registration && available && <Link className="auth-secondary-link" to={authRoutes.forgotPassword.path}>Forgot password?</Link>}
          </div>
          <input className={input} id="auth-password" name="password" type={showPasswords ? 'text' : 'password'}
            autoComplete={registration ? 'new-password' : 'current-password'} minLength={registration ? 8 : undefined} required />
        </div>
        {registration && <label className="grid gap-1 text-sm">Confirm password<input className={input} name="confirmPassword" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" minLength={8} required /></label>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showPasswords} onChange={event => setShowPasswords(event.currentTarget.checked)} />Show password{registration ? 's' : ''}</label>
        <button className="app-button app-button--primary" type="submit">{busy ? 'Please wait…' : title}</button>
        {!registration && auth.emailRegistrationEnabled && <p className="auth-create-account">Don’t have an account?{' '}
          <Link className="auth-create-account__link" to={authRoutes.register.path + search}>Create account</Link>
        </p>}
      </fieldset>
    </form>}
    {!registration && available && auth.googleEnabled && <button className="app-button app-button--secondary" type="button" disabled={busy}
      onClick={() => void perform(() => auth.client!.signInWithGoogle(), 'Google sign-in could not start. Try again later.')}>
      Continue with Google
    </button>}
    {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
    {registration && <Link className="block w-fit text-[var(--color-focus)] underline" to={authRoutes.login.path + search}>Back to sign in</Link>}
  </AuthPanel>;
}

export function ForgotPasswordPage() {
  const { status, client } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!client || pending.current) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    pending.current = true;
    setBusy(true);
    try { await client.requestPasswordReset(email); } catch { /* Keep the response indistinguishable. */ }
    setSent(true); pending.current = false; setBusy(false);
    navigate(authRoutes.verifyEmail.path, { state: { email, purpose: 'recovery' } });
  }
  return <AuthPanel title="Reset your password">
    {status === 'loading' && <p role="status">Checking your session…</p>}
    {status === 'ready' && client && !sent && <form onSubmit={submit} className="space-y-4"><label className="grid gap-1 text-sm">Email<input className={input} name="email" type="email" autoComplete="email" required /></label>
      <button className="app-button app-button--primary" disabled={busy}>{busy ? 'Please wait…' : 'Send reset link'}</button></form>}
    {sent && <p role="status">If an account matches that address, a password reset link will arrive shortly.</p>}
    {status === 'disabled' && <p role="alert">Accounts are unavailable on this instance.</p>}
    <Link className="block w-fit text-[var(--color-focus)] underline" to={authRoutes.login.path}>Back to sign in</Link>
  </AuthPanel>;
}

export function EmailOtpPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = location.state as { email?: string; purpose?: string } | null;
  const purpose = routeState?.purpose === 'recovery' ? 'recovery' : 'signup';
  const [email, setEmail] = useState(routeState?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(60);
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    if (!verified || auth.status !== 'ready') return;
    if (purpose === 'signup' && auth.user) navigate(authRoutes.account.path, { replace: true });
    if (purpose === 'recovery' && auth.recoveryVerified && auth.user) navigate(authRoutes.resetPassword.path, { replace: true });
  }, [auth.recoveryVerified, auth.status, auth.user, navigate, purpose, verified]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.client || pending.current || verified) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const address = String(fields.get('email') ?? '').trim();
    const token = String(fields.get('token') ?? '').trim();
    if (!address || !token) return;
    const tokenField = form.elements.namedItem('token');
    if (tokenField instanceof HTMLInputElement) tokenField.value = '';
    pending.current = true; setBusy(true); setFailed(false); setMessage('');
    try {
      await auth.client.verifyOtp(address, token, purpose);
      setEmail(address); setVerified(true);
      setMessage(purpose === 'signup' ? 'Email verified. Opening your account…' : 'Recovery verified. Preparing a secure password reset…');
    } catch {
      setFailed(true); setMessage('That code could not be verified. It may be incorrect, expired, or already used. Request a new code and try again.');
    } finally { pending.current = false; setBusy(false); }
  }

  async function resend() {
    if (!auth.client || pending.current || cooldown > 0) return;
    const address = email.trim();
    if (!address) { setFailed(true); setMessage('Enter the email address that received the code.'); return; }
    pending.current = true; setResending(true); setFailed(false); setMessage('');
    try {
      if (purpose === 'signup') await auth.client.resendConfirmation(address);
      else await auth.client.requestPasswordReset(address);
      setMessage('If a code is available for that address, a new code will be sent.');
      setCooldown(60);
    } catch {
      setFailed(true); setMessage('A new code could not be sent. Wait a little and try again.');
      setCooldown(60);
    } finally { pending.current = false; setResending(false); }
  }

  return <AuthPanel title={purpose === 'signup' ? 'Verify your email' : 'Enter recovery code'}>
    {auth.status === 'loading' && <p role="status">Checking account status…</p>}
    {auth.status === 'error' && <p role="alert">Account access could not be initialized. Reload the page to retry.</p>}
    {auth.status === 'ready' && auth.client && !verified && <>
      <p className="supporting-text">Enter the code from your email. You can read it on another device. Codes expire according to the email provider settings.</p>
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={busy || resending} className="space-y-4">
          <label className="grid gap-1 text-sm">Email<input className={input} name="email" type="email" autoComplete="email" value={email}
            onChange={event => setEmail(event.currentTarget.value)} required /></label>
          <label className="grid gap-1 text-sm">Email code<input className={input} name="token" type="text" inputMode="numeric"
            autoComplete="one-time-code" aria-describedby="otp-help" required /></label>
          <p id="otp-help" className="supporting-text text-sm">Enter the code exactly as shown in the email.</p>
          <button className="app-button app-button--primary" disabled={busy || resending}>{busy ? 'Verifying…' : 'Verify code'}</button>
        </fieldset>
      </form>
      <button type="button" className="app-button app-button--secondary" disabled={busy || resending || cooldown > 0}
        onClick={() => void resend()}>{resending ? 'Sending…' : cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}</button>
      <p className="supporting-text">If a code expired, request a new one. Only the newest code can be used.</p>
    </>}
    {verified && <p role="status">{message}</p>}
    {message && !verified && <p role={failed ? 'alert' : 'status'}>{message}</p>}
    <Link className="block w-fit text-[var(--color-focus)] underline" to={purpose === 'signup' ? authRoutes.register.path : authRoutes.forgotPassword.path}>
      {purpose === 'signup' ? 'Back to Create account' : 'Back to Forgot Password'}
    </Link>
  </AuthPanel>;
}

export function ResetPasswordPage() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const [show, setShow] = useState(false);
  const [complete, setComplete] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!auth.client || pending.current || !auth.recoveryVerified) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get('password') ?? '');
    if (password !== String(fields.get('confirmPassword') ?? '')) { setFailed(true); setMessage('Passwords do not match.'); return; }
    pending.current = true; setBusy(true); setMessage('');
    try {
      await auth.client.updatePassword(password);
      await auth.client.signOut();
      setComplete(true); setMessage('Password updated. Sign in with your new password.');
      window.history.replaceState(window.history.state, '', authRoutes.resetPassword.path);
    } catch { setFailed(true); setMessage('This reset link is invalid or expired. Request a new link and try again.'); }
    finally { pending.current = false; setBusy(false); }
  }
  if (complete) return <AuthPanel title="Password updated"><p role="status">{message}</p><Link className="app-button app-button--secondary" to={authRoutes.login.path} replace>Back to sign in</Link></AuthPanel>;
  return <AuthPanel title="Choose a new password">
    {auth.status === 'loading' && <p role="status">Verifying reset link…</p>}
    {auth.status === 'ready' && auth.recoveryVerified && auth.user && <form onSubmit={submit} className="space-y-4"><fieldset disabled={busy} className="space-y-4">
      <label className="grid gap-1 text-sm">New password<input className={input} name="password" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={8} required /></label>
      <label className="grid gap-1 text-sm">Confirm new password<input className={input} name="confirmPassword" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={8} required /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={show} onChange={event => setShow(event.currentTarget.checked)} />Show passwords</label>
      <button className="app-button app-button--primary">{busy ? 'Please wait…' : 'Update password'}</button>
    </fieldset></form>}
    {auth.status !== 'loading' && !(auth.recoveryVerified && auth.user) && <><p role="alert">This reset link is invalid, expired, or was opened in a different browser. Request a new link from sign in.</p><Link className="app-button app-button--secondary" to={authRoutes.forgotPassword.path}>Request another link</Link></>}
    {message && !complete && <p role={failed ? 'alert' : 'status'}>{message}</p>}
  </AuthPanel>;
}

export function AuthCallbackPage() {
  const { status, user, recoveryVerified, callbackVerified } = useAuth();
  const { search, hash, pathname } = useLocation();
  const failed = [search, hash].some(value => new URLSearchParams(value.slice(1)).has('error'));
  useEffect(() => {
    if ((search || hash) && (failed || status !== 'loading')) {
      window.history.replaceState(window.history.state, '', pathname);
    }
  }, [failed, hash, pathname, search, status]);
  if (status === 'ready' && recoveryVerified && user && !failed) return <Navigate to={authRoutes.resetPassword.path} replace />;
  if (status === 'ready' && callbackVerified && user && !failed) return <Navigate to={authRoutes.account.path} replace />;
  return <AuthPanel title="Complete sign-in">
    {status === 'loading' && !failed ? <p role="status">Verifying sign-in link…</p> : <>
      <p role="alert">The sign-in link could not complete. Start again from the sign-in page.</p>
      <Link className="app-button app-button--secondary" to={authRoutes.login.path} replace>Back to sign in</Link>
    </>}
  </AuthPanel>;
}

export function AccountPage() {
  const { user, client } = useAuth();
  const owner = user?.id;
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<'loading' | 'missing' | 'ready' | 'error'>('loading');
  const [savedName, setSavedName] = useState('');
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<'saved' | 'error'>();
  const [editingName, setEditingName] = useState(false);
  const editing = useRef(false);
  const live = useRef(false);
  const [saving, setSaving] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const passwordPending = useRef(false);
  const [passwordFeedback, setPasswordFeedback] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => {
    if (!owner || !client) return;
    const controller = new AbortController();
    setProfile('loading');
    void client.data.getProfile(owner, controller.signal).then(value => {
      if (!controller.signal.aborted) {
        setName(value ?? user?.displayName ?? '');
        setSavedName(value ?? user?.displayName ?? '');
        setEditingName(false);
        setProfile(value ? 'ready' : 'missing');
      }
    }).catch(() => { if (!controller.signal.aborted) setProfile('error'); });
    return () => controller.abort();
  }, [owner, client, revision, user?.displayName]);
  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !owner || !name.trim() || editing.current) return;
    editing.current = true;
    setSaving(true);
    setFeedback(undefined);
    try {
      const displayName = name.trim();
      await client.data.saveProfile(owner, displayName);
      if (live.current) {
        setName(displayName);
        setSavedName(displayName);
        setProfile('ready');
        setFeedback('saved');
        setEditingName(false);
      }
    } catch {
      if (live.current) setFeedback('error');
    } finally {
      editing.current = false;
      if (live.current) setSaving(false);
    }
  }
  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !owner || !user?.email || passwordPending.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const current = String(fields.get('currentPassword') ?? '');
    const next = String(fields.get('newPassword') ?? '');
    if (next !== String(fields.get('confirmPassword') ?? '')) { setPasswordFeedback('New passwords do not match.'); return; }
    passwordPending.current = true; setPasswordBusy(true); setPasswordFeedback('');
    try {
      await client.changePassword(current, next, owner, user.email);
      form.reset(); setPasswordFeedback('Password updated.');
    } catch { setPasswordFeedback('Could not verify the current password or update your password.'); }
    finally { passwordPending.current = false; setPasswordBusy(false); }
  }
  return <PersonalArea title="Settings">
    <section className="settings-section">
    <div className="settings-identity"><span className="profile-initial" aria-hidden="true">{(savedName || (profile === 'missing' ? user?.displayName : '') || '').trim()[0]?.toLocaleUpperCase() || 'S'}</span>
      <div><h2>{savedName || (profile === 'missing' ? user?.displayName : '') || 'Your profile'}</h2>{user?.email && <p className="supporting-text">{user.email}</p>}</div>
    </div>
    <div className="settings-editor">
    {profile === 'loading' && <p role="status">Loading profile…</p>}
    {profile === 'error' && <div><p role="alert">Could not load your profile.</p><button type="button"
      className="app-button app-button--secondary" onClick={() => setRevision(revision + 1)}>Retry profile</button></div>}
    {(profile === 'ready' || profile === 'missing') && !editingName &&
      <button type="button" className="text-link" onClick={() => { setName(savedName); setFeedback(undefined); setEditingName(true); }}>Edit display name</button>}
    {feedback === 'saved' && <p role="status">Display name saved.</p>}
    {editingName && <form className="space-y-3" onSubmit={saveName}>
      <label className="grid gap-1">Display name<input className={input} value={name} maxLength={80} required
        onChange={event => { setName(event.currentTarget.value); setFeedback(undefined); }} disabled={saving} /></label>
      <button type="submit" className="app-button app-button--secondary" disabled={saving || !name.trim() || name.trim() === savedName}>
        {saving ? 'Saving…' : 'Save display name'}
      </button>
      <button type="button" className="text-link" disabled={saving} onClick={() => { setEditingName(false); setFeedback(undefined); }}>Cancel</button>
      {feedback === 'error' && <p role="alert">Could not save your display name. Try again.</p>}
    </form>}
    </div></section>
    <section className="settings-session"><div><h2>Change password</h2><p className="supporting-text">Verify your current password before choosing a new one.</p></div>
      <form className="settings-editor space-y-3" onSubmit={changePassword}>
        <label className="grid gap-1">Current password<input className={input} name="currentPassword" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required disabled={passwordBusy} /></label>
        <label className="grid gap-1">New password<input className={input} name="newPassword" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} required disabled={passwordBusy} /></label>
        <label className="grid gap-1">Confirm new password<input className={input} name="confirmPassword" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} required disabled={passwordBusy} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={showPassword} onChange={event => setShowPassword(event.currentTarget.checked)} />Show passwords</label>
        <button className="app-button app-button--secondary" disabled={passwordBusy}>{passwordBusy ? 'Updating…' : 'Change password'}</button>
        {passwordFeedback && <p role={passwordFeedback === 'Password updated.' ? 'status' : 'alert'}>{passwordFeedback}</p>}
      </form>
    </section>
    <section className="settings-session"><div><h2>Account session</h2><p className="supporting-text">Sign out on this device.</p></div>
      <SignOut className="app-button app-button--secondary" /></section>
  </PersonalArea>;
}
