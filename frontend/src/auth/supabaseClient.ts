import { createClient } from '@supabase/supabase-js';
import type { AuthClient } from './authClient';
import type { AuthConfig } from './authConfig';
import { authRoutes } from './authRoutes';
import { HISTORY_PAGE_SIZE, type AccountData } from './accountData';

export function createSupabaseAuth(config: AuthConfig): AuthClient {
  const sdk = createClient(config.url, config.key, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const { auth } = sdk;
  const shapeUser = (user: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null | undefined) => user ? ({
    id: user.id, email: user.email,
    displayName: typeof user.user_metadata?.display_name === 'string' ? user.user_metadata.display_name : undefined,
  }) : null;
  async function bearer(owner: string) {
    const { data, error } = await auth.getSession();
    if (error || data.session?.user.id !== owner) throw new Error('Account session changed.');
    // Pin each request to the intended session so SDK refresh/account changes cannot retarget a queued write.
    return `Bearer ${data.session.access_token}`;
  }
  const data: AccountData = {
    async getProfile(id, signal) {
      const response = await sdk.from('profiles').select('display_name').eq('id', id)
        .setHeader('Authorization', await bearer(id)).abortSignal(signal).maybeSingle();
      if (response.error) throw response.error;
      return response.data?.display_name ?? null;
    },
    async saveProfile(id, name) {
      const token = await bearer(id);
      const updated = await sdk.from('profiles').update({ display_name: name }).eq('id', id)
        .select('id').setHeader('Authorization', token);
      if (updated.error) throw updated.error;
      if (updated.data.length) return;
      const inserted = await sdk.from('profiles').insert({ display_name: name }).select('id').single()
        .setHeader('Authorization', await bearer(id));
      if (inserted.error || inserted.data?.id !== id) throw new Error('Could not confirm profile creation.');
    },
    async saveAnalysis(id, metadata, signal) {
      const token = await bearer(id);
      signal.throwIfAborted();
      const response = await sdk.from('analyses').insert(metadata).select('id,user_id').abortSignal(signal)
        .single().retry(false).setHeader('Authorization', token);
      if (response.error || !response.data?.id || response.data.user_id !== id) throw new Error('Could not confirm save.');
    },
    async history(id, { shotNames, ascending, page }, signal) {
      if (!shotNames.length) return { rows: [], total: 0 };
      const start = page * HISTORY_PAGE_SIZE;
      const response = await sdk.from('analyses')
        .select('id,created_at,predicted_shot,model_score,model_version,checkpoint_epoch,requested_frame_count,valid_crop_count', { count: 'exact' })
        .eq('user_id', id).in('predicted_shot', shotNames)
        .order('created_at', { ascending }).order('id', { ascending }).range(start, start + HISTORY_PAGE_SIZE - 1)
        .setHeader('Authorization', await bearer(id)).abortSignal(signal);
      if (response.error || response.count === null) throw new Error('Could not read history.');
      return { rows: response.data, total: response.count };
    },
    async count(id, { shot, since }, signal) {
      let query = sdk.from('analyses').select('id', { count: 'exact', head: true }).eq('user_id', id);
      if (shot) query = query.eq('predicted_shot', shot);
      if (since) query = query.gte('created_at', since);
      const response = await query.setHeader('Authorization', await bearer(id)).abortSignal(signal);
      if (response.error || response.count === null) throw new Error('Could not count analyses.');
      return response.count;
    },
    async deleteAnalysis(id, analysisId) {
      const response = await sdk.from('analyses').delete().eq('user_id', id).eq('id', analysisId)
        .select('id').setHeader('Authorization', await bearer(id));
      if (response.error || response.data.length !== 1) throw new Error('Could not confirm deletion.');
    },
  };
  const callback = () => new URL(authRoutes.callback.path, window.location.origin).href;

  return {
    data,
    inferenceBearer: bearer,
    async getUser() {
      const initialization = await auth.initialize();
      if (initialization.error) throw initialization.error;
      const { data, error } = await auth.getSession();
      if (error) throw error;
      return shapeUser(data.session?.user);
    },
    subscribe(onUser, onRecovery) {
      const { data } = auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') onRecovery();
        if (event !== 'INITIAL_SESSION') onUser(shapeUser(session?.user), event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY');
      });
      return () => data.subscription.unsubscribe();
    },
    async signIn(email, password) {
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) throw error;
    },
    async register(email, password, displayName) {
      if (!config.emailRegistrationEnabled) throw new Error('Email registration is disabled.');
      const { error } = await auth.signUp({ email, password, options: { emailRedirectTo: callback(), data: { display_name: displayName.trim() } } });
      if (error) throw error;
    },
    async verifyOtp(email, token, purpose) {
      const { data: verified, error } = await auth.verifyOtp({
        email: email.trim(), token: token.trim(), type: purpose === 'signup' ? 'email' : 'recovery',
      });
      if (error) throw error;
      if (!verified.user) throw new Error('Email verification did not return a user.');
      if (purpose === 'signup') {
        const displayName = verified.user.user_metadata?.display_name;
        if (typeof displayName === 'string' && displayName.trim()) {
          try { await data.saveProfile(verified.user.id, displayName.trim()); } catch { /* The account can retry profile editing in Settings. */ }
        }
      }
    },
    async resendConfirmation(email) {
      if (!config.emailRegistrationEnabled) throw new Error('Email registration is disabled.');
      const { error } = await auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: callback() } });
      if (error) throw error;
    },
    async requestPasswordReset(email) {
      const { error } = await auth.resetPasswordForEmail(email.trim(), { redirectTo: callback() });
      if (error) throw error;
    },
    async updatePassword(password) {
      const { error } = await auth.updateUser({ password });
      if (error) throw error;
    },
    async changePassword(currentPassword, password, userId, email) {
      const { data: previous, error: sessionError } = await auth.getSession();
      if (sessionError || previous.session?.user.id !== userId) throw new Error('Account session changed.');
      let verified;
      let verifyError;
      try {
        ({ data: verified, error: verifyError } = await auth.signInWithPassword({ email, password: currentPassword }));
      } catch (error) {
        if (previous.session) await auth.setSession({ access_token: previous.session.access_token, refresh_token: previous.session.refresh_token });
        throw error;
      }
      if (verifyError || verified.user?.id !== userId) {
        if (previous.session) await auth.setSession({ access_token: previous.session.access_token, refresh_token: previous.session.refresh_token });
        throw new Error('Current password could not be verified.');
      }
      const { error } = await auth.updateUser({ password });
      if (error) throw error;
    },
    async signInWithGoogle() {
      if (!config.googleEnabled) throw new Error('Google sign-in is disabled.');
      const { error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback() } });
      if (error) throw error;
    },
    async signOut() {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
    },
  };
}
