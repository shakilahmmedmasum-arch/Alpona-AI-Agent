import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Save, Users, Trash2, UserPlus, CheckCircle2, Globe, Download, Upload } from 'lucide-react';
import type { BusinessSettings, UserPublic, UserRole } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { useI18n, type AppLanguage } from '../lib/i18n';
import {
  exportFullBackupPackage,
  importFullBackupPackage,
  syncWorkspaceSnapshotFromServer,
} from '../lib/localBackup';

interface SettingsViewProps {
  currentUser: UserPublic;
}

export function SettingsView({ currentUser }: SettingsViewProps) {
  const { lang, setLang, t } = useI18n();
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState('');
  const [error, setError] = useState('');
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role: 'agent' as UserRole,
  });

  async function loadAll() {
    setLoading(true);
    try {
      const sRes = await apiFetch<{ settings: BusinessSettings }>('/api/settings');
      setSettings(sRes.settings);
      if (sRes.settings.language && sRes.settings.language !== lang) {
        setLang(sRes.settings.language);
      }
      if (currentUser.role === 'admin') {
        const uRes = await apiFetch<{ users: UserPublic[] }>('/api/users');
        setUsers(uRes.users);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('সেটিংস লোড করা যায়নি।', 'Failed to load settings.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.role]);

  async function handleLanguageSelect(nextLang: AppLanguage) {
    setLang(nextLang);
    if (settings) {
      setSettings({ ...settings, language: nextLang });
    }
    setError('');
    try {
      await apiFetch<{ language: AppLanguage; settings: BusinessSettings }>(
        '/api/settings/language',
        {
          method: 'PATCH',
          body: JSON.stringify({ language: nextLang }),
        }
      );
      setSavedNotice(true);
      syncWorkspaceSnapshotFromServer();
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('ভাষা সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save language preference.')
      );
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch<{ settings: BusinessSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...settings, language: lang }),
      });
      setSettings(res.settings);
      setSavedNotice(true);
      syncWorkspaceSnapshotFromServer();
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save settings.')
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleAddUser(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ user: UserPublic }>('/api/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      });
      setUsers((prev) => [...prev, res.user]);
      setNewUser({ name: '', email: '', password: '', role: 'agent' });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('সদস্য যোগ করা যায়নি।', 'Failed to add member.')
      );
    }
  }

  async function handleDeleteUser(id: string) {
    setError('');
    try {
      await apiFetch(`/api/users/${id}`, { method: 'DELETE' });
      setUsers((prev) => prev.filter((u) => u.id !== id));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('সদস্য মুছে ফেলা যায়নি।', 'Failed to remove member.')
      );
    }
  }

  async function handleExportBackup() {
    setBackupBusy(true);
    setError('');
    setBackupStatus('');
    try {
      const pkg = await exportFullBackupPackage();
      const blob = new Blob([JSON.stringify(pkg)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alpona-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupStatus(
        t(
          `ব্যাকআপ ডাউনলোড সম্পন্ন (${pkg.snapshot.products.length}টি পণ্য, ${pkg.mediaFiles.length}টি ছবি)।`,
          `Backup downloaded (${pkg.snapshot.products.length} products, ${pkg.mediaFiles.length} media files).`
        )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('ব্যাকআপ ডাউনলোড ব্যর্থ হয়েছে।', 'Backup export failed.')
      );
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupBusy(true);
    setError('');
    setBackupStatus('');
    try {
      const text = await file.text();
      const result = await importFullBackupPackage(text);
      await loadAll();
      setBackupStatus(
        t(
          `সফলভাবে রিস্টোর হয়েছে: ${result.productsCount}টি পণ্য ও ${result.mediaRestored}টি ছবি।`,
          `Restored ${result.productsCount} products and ${result.mediaRestored} media files.`
        )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('ব্যাকআপ রিস্টোর ব্যর্থ হয়েছে।', 'Backup restore failed.')
      );
    } finally {
      setBackupBusy(false);
    }
  }

  if (loading || !settings) {
    return <div className="glass-panel rounded-2xl p-8 h-96 animate-pulse" />;
  }

  const isAdmin = currentUser.role === 'admin';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('ব্যবসার সেটিংস ও নিরাপত্তা', 'Business Settings & Security')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'ভাষা পরিবর্তন, প্রতিষ্ঠানের তথ্য, ডেলিভারি চার্জ, এআই অটোমেশন ও টিম রোল পরিচালনা করুন',
              'Manage app language, business profile, delivery charges, AI automation, and team roles'
            )}
          </p>
        </div>
        {savedNotice && (
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
            <CheckCircle2 className="w-4 h-4" />
            {t('সেটিংস সংরক্ষিত হয়েছে', 'Settings saved')}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Language Switcher Card */}
      <div className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5 text-[#34f5a4]" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              {t('অ্যাপের ভাষা (Language)', 'Interface Language')}
            </h3>
            <p className="text-xs text-emerald-200/70">
              {t(
                'ড্যাশবোর্ড ও সব মেনু বাংলা অথবা ইংরেজিতে পরিবর্তন করুন',
                'Switch the dashboard and all modules between Bangla and English'
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#04100b] border border-emerald-400/20">
          <button
            type="button"
            onClick={() => handleLanguageSelect('bn')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              lang === 'bn'
                ? 'bg-[#34f5a4] text-[#03150e]'
                : 'text-emerald-100/80 hover:text-white'
            }`}
          >
            বাংলা (Bangla)
          </button>
          <button
            type="button"
            onClick={() => handleLanguageSelect('en')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              lang === 'en'
                ? 'bg-[#34f5a4] text-[#03150e]'
                : 'text-emerald-100/80 hover:text-white'
            }`}
          >
            English
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSaveSettings} className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-5">
          <h3 className="text-base font-semibold text-white pb-3 border-b border-emerald-400/15">
            {t('প্রতিষ্ঠান ও ডেলিভারি নীতিমালা', 'Business & Delivery Policies')}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ব্যবসার নাম', 'Business Name')}
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={settings.businessName}
                onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ব্যবসার ফোন নম্বর', 'Business Phone')}
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={settings.businessPhone}
                onChange={(e) => setSettings({ ...settings, businessPhone: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('দোকান / গুদামের ঠিকানা', 'Showroom / Warehouse Address')}
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={settings.businessAddress}
                onChange={(e) => setSettings({ ...settings, businessAddress: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ঢাকার ভেতরে ডেলিভারি চার্জ (৳)', 'Delivery Charge Inside Dhaka (৳)')}
              </label>
              <input
                type="number"
                disabled={!isAdmin}
                value={settings.defaultDeliveryChargeInsideDhaka}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultDeliveryChargeInsideDhaka: Number(e.target.value),
                  })
                }
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ঢাকার বাইরে ডেলিভারি চার্জ (৳)', 'Delivery Charge Outside Dhaka (৳)')}
              </label>
              <input
                type="number"
                disabled={!isAdmin}
                value={settings.defaultDeliveryChargeOutsideDhaka}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultDeliveryChargeOutsideDhaka: Number(e.target.value),
                  })
                }
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ফ্রি ডেলিভারি ন্যূনতম পিস', 'Free Delivery Minimum Qty')}
              </label>
              <input
                type="number"
                disabled={!isAdmin}
                value={settings.freeDeliveryMinQty}
                onChange={(e) =>
                  setSettings({ ...settings, freeDeliveryMinQty: Number(e.target.value) })
                }
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ডিফল্ট সর্বনিম্ন অর্ডার (MOQ)', 'Default Minimum Order (MOQ)')}
              </label>
              <input
                type="number"
                disabled={!isAdmin}
                value={settings.globalMinOrderQty}
                onChange={(e) =>
                  setSettings({ ...settings, globalMinOrderQty: Number(e.target.value) })
                }
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                {t('ডেলিভারি নীতিমালা', 'Delivery Policy Details')}
              </label>
              <textarea
                rows={2}
                disabled={!isAdmin}
                value={settings.deliveryPoliciesText}
                onChange={(e) => setSettings({ ...settings, deliveryPoliciesText: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-emerald-400/15">
            {[
              {
                key: 'aiGlobalEnabled' as const,
                title: t('এআই অটো-রিপ্লাই সক্রিয় রাখুন', 'Enable AI Auto-Reply'),
                desc: t(
                  'বন্ধ থাকলে ইনবক্সের মেসেজে এআই স্বয়ংক্রিয় উত্তর দেবে না',
                  'When disabled, AI will not reply automatically to incoming messages'
                ),
              },
              {
                key: 'autoHumanTakeoverOnUncertain' as const,
                title: t('সন্দেহজনক বা জটিল কেসে মানব হস্তান্তর', 'Auto Human Handover on Complex Queries'),
                desc: t(
                  'বাকি বা কাস্টম দরদাম হলে এআই নিজে থেকে মানুষের কাছে চ্যাট হস্তান্তর করবে',
                  'AI escalates to a human representative for credit or custom negotiation'
                ),
              },
              {
                key: 'notifyOnNewOrder' as const,
                title: t('নতুন অর্ডার নোটিফিকেশন', 'New Order Notifications'),
                desc: t(
                  'ক্রেতা অর্ডার কনফার্ম করলে ড্যাশবোর্ডে সতর্কতা দেখান',
                  'Show dashboard alerts whenever a customer confirms a new order'
                ),
              },
              {
                key: 'webhookSignatureRequired' as const,
                title: t(
                  'Meta Webhook সিগনেচার যাচাই (HMAC-SHA256)',
                  'Verify Meta Webhook Signature (HMAC-SHA256)'
                ),
                desc: t(
                  'সুরক্ষার জন্য প্রতিটি ওয়েবহুক রিকোয়েস্টের X-Hub-Signature-256 যাচাই করুন',
                  'Enforce X-Hub-Signature-256 verification on all incoming webhooks'
                ),
              },
            ].map((toggle) => (
              <div
                key={toggle.key}
                className="glass-surface rounded-xl px-4 py-3 flex items-center justify-between gap-4"
              >
                <div>
                  <div className="text-sm font-medium text-white">{toggle.title}</div>
                  <div className="text-xs text-emerald-300/65">{toggle.desc}</div>
                </div>
                <button
                  type="button"
                  disabled={!isAdmin}
                  onClick={() =>
                    setSettings({ ...settings, [toggle.key]: !settings[toggle.key] })
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer shrink-0 ${
                    settings[toggle.key]
                      ? 'bg-emerald-500 text-[#03120c]'
                      : 'bg-emerald-950 text-emerald-300/70 border border-emerald-400/20'
                  }`}
                >
                  {settings[toggle.key] ? t('চালু', 'On') : t('বন্ধ', 'Off')}
                </button>
              </div>
            ))}
          </div>

          {isAdmin && (
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>
                  {saving
                    ? t('সংরক্ষণ হচ্ছে...', 'Saving...')
                    : t('সেটিংস সেভ করুন', 'Save Settings')}
                </span>
              </button>
            </div>
          )}
        </form>

        {/* RBAC Team Panel */}
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b border-emerald-400/15">
            <Users className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">
              {t('টিম ও অ্যাক্সেস অনুমতি (RBAC)', 'Team & Access Control (RBAC)')}
            </h3>
          </div>

          {!isAdmin ? (
            <p className="text-xs text-emerald-300/70">
              {t(
                'শুধুমাত্র অ্যাডমিন রোল ব্যবহারকারীরা নতুন টিম মেম্বার যোগ বা পরিচালনা করতে পারবেন।',
                'Only Admin users can add or manage team members.'
              )}
            </p>
          ) : (
            <>
              <form onSubmit={handleAddUser} className="glass-surface rounded-xl p-4 space-y-3">
                <div className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4" />
                  <span>{t('নতুন সদস্য যোগ করুন', 'Add New Member')}</span>
                </div>
                <input
                  type="text"
                  required
                  value={newUser.name}
                  onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                  placeholder={t('নাম', 'Full Name')}
                  className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                />
                <input
                  type="email"
                  required
                  value={newUser.email}
                  onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                  placeholder={t('ইমেইল', 'Email')}
                  className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newUser.password}
                    onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                    placeholder={t('পাসওয়ার্ড (৬+ অক্ষর)', 'Password (6+ chars)')}
                    className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                  />
                  <select
                    value={newUser.role}
                    onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
                    className="w-full glass-input rounded-lg px-3 py-2 text-xs"
                  >
                    <option value="agent" className="bg-[#05100c]">
                      {t('সাপোর্ট এজেন্ট', 'Support Agent')}
                    </option>
                    <option value="manager" className="bg-[#05100c]">
                      {t('ম্যানেজার', 'Manager')}
                    </option>
                    <option value="admin" className="bg-[#05100c]">
                      {t('অ্যাডমিন', 'Admin')}
                    </option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="w-full py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-xs font-semibold text-emerald-100 cursor-pointer"
                >
                  {t('সদস্য যুক্ত করুন', 'Add Member')}
                </button>
              </form>

              <div className="space-y-2 max-h-72 overflow-y-auto">
                {users.map((u) => (
                  <div
                    key={u.id}
                    className="glass-surface rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-white font-medium truncate">{u.name}</div>
                      <div className="text-emerald-300/65 truncate">
                        {u.email} ·{' '}
                        {u.role === 'admin'
                          ? t('অ্যাডমিন', 'Admin')
                          : u.role === 'manager'
                            ? t('ম্যানেজার', 'Manager')
                            : t('এজেন্ট', 'Agent')}
                      </div>
                    </div>
                    {u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(u.id)}
                        className="p-1.5 rounded-lg text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Full Backup Export / Restore Card */}
      <div className="glass-panel rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h3 className="text-base font-semibold text-white">
            {t(
              'সম্পূর্ণ ডাটা ব্যাকআপ ও ট্রান্সফার (সব প্রোডাক্ট, ছবি ও অর্ডার)',
              'Full Workspace Backup & Transfer (Products, Photos & Orders)'
            )}
          </h3>
          <p className="text-xs text-emerald-200/75 leading-relaxed">
            {t(
              'একই ব্রাউজারে আপনার সব পরিবর্তন স্বয়ংক্রিয়ভাবে সংরক্ষিত থাকে। তবে অন্য ডিভাইস, নতুন ব্রাউজার বা Shared লিংকে একই প্রোডাক্ট ও ছবি নিতে চাইলে ব্যাকআপ ডাউনলোড করে রিস্টোর করুন।',
              'Changes auto-save in this browser. Download a backup file to move or restore all products, photos, and orders across any device, browser, or shared URL.'
            )}
          </p>
          {backupStatus && (
            <div className="text-xs font-medium text-[#34f5a4] pt-1">{backupStatus}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={backupFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportBackup}
            className="hidden"
          />
          <button
            type="button"
            disabled={backupBusy}
            onClick={handleExportBackup}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl glass-surface hover:border-emerald-400/45 text-xs font-semibold text-emerald-100 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4 text-[#34f5a4]" />
            <span>{t('ব্যাকআপ ডাউনলোড', 'Download Backup')}</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => backupFileInputRef.current?.click()}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              <span>{t('ব্যাকআপ রিস্টোর করুন', 'Restore Backup')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
