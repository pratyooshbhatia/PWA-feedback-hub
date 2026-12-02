import { useState, type FormEvent } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { getBrowserSupabaseClient } from '../lib/supabaseClient';

type AuthMode = 'password_signin' | 'magic_link' | 'password_signup';

export function AdminAuthGate() {
  const [mode, setMode] = useState<AuthMode>('password_signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    const supabase = getBrowserSupabaseClient();
    if (!supabase) {
      setErrorMsg('Supabase client is not configured yet.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMsg('Please enter your workspace email address.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'magic_link') {
        const { error } = await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) {
          setErrorMsg(error.message);
        } else {
          setInfoMsg(`Magic sign-in link sent to ${cleanEmail}. Open it from your inbox to enter the live workspace.`);
        }
      } else if (mode === 'password_signup') {
        if (password.length < 8) {
          setErrorMsg('Choose a password with at least 8 characters.');
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) {
          setErrorMsg(error.message);
        } else if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setErrorMsg(
            `An account for ${cleanEmail} already exists in Supabase Auth (for example from a prior Magic Link sign-in), so First Setup did not change its password. Set or reset the password in Supabase → Authentication → Users, or use Sign In with your existing password.`
          );
        } else if (data.session) {
          setInfoMsg(`Account created and signed in as ${cleanEmail}.`);
        } else {
          setInfoMsg(
            `Account created for ${cleanEmail}. Confirm the verification email in your inbox first, then return to Sign In.`
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) {
          setErrorMsg(
            error.message === 'Invalid login credentials'
              ? 'Invalid login credentials. If this account was first created with a Magic Link (no password) or is awaiting email confirmation, verify/update it in Supabase → Authentication → Users.'
              : error.message
          );
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 shadow-xs">
        <header className="space-y-1.5 border-b border-slate-200 pb-4">
          <p className="text-xs font-semibold text-indigo-700">Convert to App (PWA) · Live Workspace</p>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Sign in to PWA Feedback Hub</h1>
          <p className="text-xs text-slate-600">
            Authenticated via Supabase Auth (asymmetric JWKS verification) and organization RBAC.
          </p>
        </header>

        <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-md text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode('password_signin');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`py-1.5 rounded transition-colors ${
              mode === 'password_signin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('magic_link');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`py-1.5 rounded transition-colors ${
              mode === 'magic_link' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Magic Link
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('password_signup');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`py-1.5 rounded transition-colors ${
              mode === 'password_signup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            First Setup
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-red-800">{errorMsg}</div>
          )}
          {infoMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-900">{infoMsg}</div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">Work Email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-md font-mono text-xs focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          {mode !== 'magic_link' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'password_signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-md text-xs focus:border-indigo-500 outline-none"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-md disabled:opacity-50 transition-colors"
          >
            {busy
              ? 'Authenticating…'
              : mode === 'magic_link'
              ? 'Send Magic Sign-In Link'
              : mode === 'password_signup'
              ? 'Create Authorized Account'
              : 'Sign In to Live Workspace'}
          </button>
        </form>

        <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            Organization allowlist enforced
          </span>
          <span className="font-mono text-slate-400">Live Supabase Auth</span>
        </div>
      </div>
    </div>
  );
}
