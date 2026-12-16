import { useState, type FormEvent } from 'react';
import { Lock, Mail, User as UserIcon, ArrowRight, ShieldCheck } from 'lucide-react';
import type { UserPublic } from '../../shared/types';
import { apiFetch, setAuthToken } from '../lib/api';
import {
  signInWithSupabaseGoogle,
  signInWithSupabasePassword,
  signUpWithSupabasePassword,
} from '../lib/supabase';
import { useI18n } from '../lib/i18n';
import { AlponaLogo } from './AlponaLogo';

interface AuthGateProps {
  needsInitialSetup: boolean;
  envPasscodeActive: boolean;
  supabaseEnabled: boolean;
  onAuthenticated: (user: UserPublic) => void;
}

export function AuthGate({
  needsInitialSetup,
  envPasscodeActive,
  supabaseEnabled,
  onAuthenticated,
}: AuthGateProps) {
  const { lang, setLang, t } = useI18n();
  const [supabaseMode, setSupabaseMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleSupabaseGoogle() {
    setError('');
    setNotice('');
    setGoogleLoading(true);
    try {
      await signInWithSupabaseGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Supabase Google লগইন ব্যর্থ হয়েছে।', 'Supabase Google login failed.')
      );
      setGoogleLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (supabaseEnabled && (email.trim() || !envPasscodeActive)) {
        if (supabaseMode === 'signup') {
          const result = await signUpWithSupabasePassword(name, email, password);
          if (result.emailConfirmationRequired || !result.accessToken) {
            setNotice(
              t(
                'আপনার ইমেইলে ভেরিফিকেশন লিংক পাঠানো হয়েছে। ইমেইল ভেরিফাই করে লগইন করুন।',
                'A verification link has been sent to your email. Please verify and sign in.'
              )
            );
            setSupabaseMode('login');
            return;
          }
          setAuthToken(result.accessToken);
          const me = await apiFetch<{ user: UserPublic }>('/api/auth/me');
          onAuthenticated(me.user);
          return;
        }

        const result = await signInWithSupabasePassword(email, password);
        setAuthToken(result.accessToken);
        const me = await apiFetch<{ user: UserPublic }>('/api/auth/me');
        onAuthenticated(me.user);
        return;
      }

      const endpoint = needsInitialSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = needsInitialSetup ? { name, email, password } : { email, password };
      const res = await apiFetch<{ token: string; user: UserPublic }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('লগইন ব্যর্থ হয়েছে।', 'Login failed.'));
    } finally {
      setLoading(false);
    }
  }

  const showNameField = supabaseEnabled ? supabaseMode === 'signup' : needsInitialSetup;

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md glass-panel rounded-2xl p-8 shadow-2xl">
        <div className="flex items-center justify-between gap-3 mb-7">
          <div className="flex items-center gap-3.5">
            <AlponaLogo className="w-11 h-11 shrink-0" />
            <div>
              <h1 className="text-xl font-bold text-emerald-50 tracking-tight">
                {t('আলপনা এআই বিজনেস', 'Alpona AI Business')}
              </h1>
              <p className="text-xs text-emerald-300/75 mt-0.5">
                {t(
                  'পাইকারি থ্রি-পিস অটোমেশন ও এআই সেলস প্যানেল',
                  'Wholesale Three-Piece Automation & AI Panel'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}
            className="px-2.5 py-1 rounded-lg glass-surface text-xs font-semibold text-emerald-200 hover:text-white cursor-pointer shrink-0"
          >
            {lang === 'bn' ? 'EN' : 'বাংলা'}
          </button>
        </div>

        <div className="mb-5">
          <h2 className="text-lg font-semibold text-white">
            {supabaseEnabled
              ? supabaseMode === 'signup'
                ? t('Supabase দিয়ে নতুন অ্যাকাউন্ট তৈরি করুন', 'Create Account with Supabase')
                : t('অ্যাডমিন প্যানেলে প্রবেশ করুন', 'Sign in to Admin Panel')
              : needsInitialSetup
                ? t('প্রাথমিক অ্যাডমিন অ্যাকাউন্ট তৈরি করুন', 'Create Initial Admin Account')
                : t('অ্যাডমিন প্যানেলে প্রবেশ করুন', 'Sign in to Admin Panel')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-1">
            {supabaseEnabled
              ? t(
                  'আপনার Supabase অ্যাকাউন্ট দিয়ে নিরাপদভাবে ড্যাশবোর্ডে প্রবেশ করুন।',
                  'Sign in securely using your Supabase account.'
                )
              : needsInitialSetup
                ? t(
                    'প্রথমবার ব্যবহারের জন্য আপনার প্রধান অ্যাডমিন অ্যাকাউন্ট তৈরি করুন।',
                    'Create your primary admin account to get started.'
                  )
                : envPasscodeActive
                  ? t(
                      'অ্যাডমিন ইমেইল ও পাসওয়ার্ড অথবা মাস্টার পাসকোড দিয়ে প্রবেশ করুন।',
                      'Sign in with your email and password or master passcode.'
                    )
                  : t(
                      'আপনার অ্যাডমিন ইমেইল ও পাসওয়ার্ড দিয়ে ড্যাশবোর্ডে প্রবেশ করুন।',
                      'Sign in with your admin email and password.'
                    )}
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {notice && (
          <div className="mb-5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-4 py-3 text-sm text-emerald-100">
            {notice}
          </div>
        )}

        {supabaseEnabled && (
          <>
            <button
              type="button"
              onClick={handleSupabaseGoogle}
              disabled={loading || googleLoading}
              className="w-full flex items-center justify-center gap-3 rounded-xl bg-white hover:bg-emerald-50 text-slate-900 font-semibold text-sm py-3 px-5 transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>
                {googleLoading
                  ? t('Supabase যাচাই হচ্ছে...', 'Connecting Supabase...')
                  : t('Google দিয়ে চালিয়ে যান (Supabase)', 'Continue with Google (Supabase)')}
              </span>
            </button>

            <div className="my-5 flex items-center gap-3">
              <span className="h-px flex-1 bg-emerald-400/20" />
              <span className="text-[11px] uppercase tracking-wider text-emerald-300/65">
                {t('অথবা ইমেইল ও পাসওয়ার্ড দিয়ে', 'or with email & password')}
              </span>
              <span className="h-px flex-1 bg-emerald-400/20" />
            </div>
          </>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {showNameField && (
            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('মালিকের / অ্যাডমিনের নাম', 'Owner / Admin Name')}
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('যেমন: মোঃ আরিফুল ইসলাম', 'e.g. Ariful Islam')}
                  className="w-full glass-input rounded-xl pl-10 pr-4 py-2.5 text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
              {t('ইমেইল ঠিকানা', 'Email Address')}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required={!envPasscodeActive}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@alpona.com"
                className="w-full glass-input rounded-xl pl-10 pr-4 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
              {t('পাসওয়ার্ড', 'Password')}{' '}
              {showNameField ? t('(কমপক্ষে ৬ অক্ষর)', '(min 6 chars)') : ''}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={showNameField ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full glass-input rounded-xl pl-10 pr-4 py-2.5 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || googleLoading}
            className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm py-3 px-5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <span>
              {loading
                ? t('যাচাই করা হচ্ছে...', 'Verifying...')
                : supabaseEnabled
                  ? supabaseMode === 'signup'
                    ? t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')
                    : t('সাইন ইন করুন', 'Sign In')
                  : needsInitialSetup
                    ? t('অ্যাডমিন অ্যাকাউন্ট তৈরি করুন', 'Create Admin Account')
                    : t('লগইন করুন', 'Login')}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        {supabaseEnabled && (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => {
                setError('');
                setNotice('');
                setSupabaseMode((m) => (m === 'login' ? 'signup' : 'login'));
              }}
              className="text-xs text-emerald-300 hover:text-white underline underline-offset-4 cursor-pointer"
            >
              {supabaseMode === 'login'
                ? t('নতুন অ্যাকাউন্ট তৈরি করতে চান? সাইন আপ করুন', 'Need an account? Sign up')
                : t('আগে থেকেই অ্যাকাউন্ট আছে? সাইন ইন করুন', 'Already have an account? Sign in')}
            </button>
          </div>
        )}

        <div className="mt-6 pt-5 border-t border-emerald-400/15 flex items-center gap-2 text-xs text-emerald-300/65">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            {t(
              'সকল অ্যাডমিন রুট এনক্রিপ্টেড সেশন ও রোল-ভিত্তিক অনুমতির মাধ্যমে সুরক্ষিত',
              'All admin routes are protected with encrypted sessions and role-based access control'
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
