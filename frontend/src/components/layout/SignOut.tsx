import { useRef, useState } from 'react';
import { useAuth } from '../../auth/AuthContext';

export function SignOut({ className }: { className: string }) {
  const { client } = useAuth();
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const pending = useRef(false);
  async function logout() {
    if (!client || pending.current) return;
    pending.current = true;
    setState('busy');
    try { await client.signOut(); }
    catch { setState('error'); }
    finally { pending.current = false; }
  }
  return <>
    <button type="button" className={className} disabled={state === 'busy'} onClick={() => void logout()}>
      {state === 'busy' ? 'Signing out…' : 'Sign out'}
    </button>
    {state === 'error' && <p role="alert">Could not sign out. Try again.</p>}
  </>;
}