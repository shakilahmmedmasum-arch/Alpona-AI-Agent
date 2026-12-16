import { useState, type FormEvent } from 'react';
import { Lock, Mail, User as UserIcon, ArrowRight, ShieldCheck } from 'lucide-react';
import type { UserPublic } from '../../shared/types';
import { apiFetch, setAuthToken } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { AlponaLogo } from './AlponaLogo';

interface AuthGateProps {
  needsInitialSetup: boolean;
  envPasscodeActive: boolean;
  onAuthenticated: (user: UserPublic) => void;
}

export function AuthGate({
  needsInitialSetup,
  envPasscodeActive,
  onAuthenticated,
}: AuthGateProps) {
  const { lang, setLang, t } = useI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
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
            {needsInitialSetup
              ? t('প্রাথমিক অ্যাডমিন অ্যাকাউন্ট তৈরি করুন', 'Create Initial Admin Account')
              : t('অ্যাডমিন প্যানেলে প্রবেশ করুন', 'Sign in to Admin Panel')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-1">
            {needsInitialSetup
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

        <form onSubmit={handleSubmit} className="space-y-4">
          {needsInitialSetup && (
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
              {t('পাসওয়ার্ড', 'Password')} {needsInitialSetup ? t('(কমপক্ষে ৬ অক্ষর)', '(min 6 chars)') : ''}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={needsInitialSetup ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full glass-input rounded-xl pl-10 pr-4 py-2.5 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm py-3 px-5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <span>
              {loading
                ? t('যাচাই করা হচ্ছে...', 'Verifying...')
                : needsInitialSetup
                  ? t('অ্যাডমিন অ্যাকাউন্ট তৈরি করুন', 'Create Admin Account')
                  : t('লগইন করুন', 'Login')}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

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
