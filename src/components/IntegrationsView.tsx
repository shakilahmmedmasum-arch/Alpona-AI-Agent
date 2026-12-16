import { useEffect, useState, type FormEvent } from 'react';
import {
  Copy,
  Check,
  RefreshCw,
  Save,
  AlertTriangle,
  Link2,
  ShieldCheck,
  PlugZap,
} from 'lucide-react';
import type { IntegrationPublicStatus, WebhookErrorLog } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { formatDateTimeLocale, useI18n } from '../lib/i18n';

export function IntegrationsView() {
  const { lang, t } = useI18n();
  const [status, setStatus] = useState<IntegrationPublicStatus | null>(null);
  const [logs, setLogs] = useState<WebhookErrorLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [testBanner, setTestBanner] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    metaAppId: '',
    metaAppSecret: '',
    metaVerifyToken: '',
    messengerPageId: '',
    messengerAccessToken: '',
    whatsappPhoneNumberId: '',
    whatsappBusinessAccountId: '',
    whatsappAccessToken: '',
  });

  async function loadIntegrations() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        integration: IntegrationPublicStatus;
        logs: WebhookErrorLog[];
      }>('/api/integrations');
      setStatus(res.integration);
      setLogs(res.logs);
      setForm((prev) => ({
        ...prev,
        metaAppId: res.integration.metaAppId || '',
        metaVerifyToken: res.integration.metaVerifyToken || '',
        messengerPageId: res.integration.messengerPageId || '',
        whatsappPhoneNumberId: res.integration.whatsappPhoneNumberId || '',
        whatsappBusinessAccountId: res.integration.whatsappBusinessAccountId || '',
      }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('ইন্টিগ্রেশন তথ্য লোড করা যায়নি।', 'Failed to load integration status.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadIntegrations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setTestBanner('');
    try {
      const res = await apiFetch<{
        integration: IntegrationPublicStatus;
        logs: WebhookErrorLog[];
      }>('/api/integrations', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setStatus(res.integration);
      setLogs(res.logs);
      setForm((prev) => ({
        ...prev,
        metaAppSecret: '',
        messengerAccessToken: '',
        whatsappAccessToken: '',
      }));
      setTestBanner(
        t(
          'ক্রেডেনশিয়াল নিরাপদভাবে সার্ভারে সংরক্ষিত হয়েছে। এখন সংযোগ যাচাই করুন।',
          'Credentials saved securely on server. Now run a live connection test.'
        )
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save credentials.')
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setError('');
    setTestBanner('');
    try {
      const res = await apiFetch<{
        results: {
          messenger: { connected: boolean; message: string };
          whatsapp: { connected: boolean; message: string };
        };
        integration: IntegrationPublicStatus;
        logs: WebhookErrorLog[];
      }>('/api/integrations/test', { method: 'POST' });
      setStatus(res.integration);
      setLogs(res.logs);
      setTestBanner(
        `${t('মেসেঞ্জার', 'Messenger')}: ${res.results.messenger.message} · ${t(
          'হোয়াটসঅ্যাপ',
          'WhatsApp'
        )}: ${res.results.whatsapp.message}`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('সংযোগ পরীক্ষা করা যায়নি।', 'Connection test failed.')
      );
    } finally {
      setTesting(false);
    }
  }

  function copyValue(val: string, field: string) {
    navigator.clipboard.writeText(val).catch(() => {});
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  }

  if (loading || !status) {
    return <div className="glass-panel rounded-2xl p-8 h-96 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('মেটা ইন্টিগ্রেশন ও ওয়েবহুক', 'Meta Integration & Webhooks')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'অফিশিয়াল Facebook Messenger Platform API ও WhatsApp Business Cloud API সংযোগ',
              'Official Facebook Messenger Platform API and WhatsApp Business Cloud API setup'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={handleTestConnection}
          disabled={testing}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer disabled:opacity-50"
        >
          <PlugZap className="w-4 h-4" />
          <span>{testing ? t('যাচাই হচ্ছে...', 'Testing...') : t('লাইভ সংযোগ যাচাই করুন', 'Test Live Connection')}</span>
        </button>
      </div>

      {/* Honest Connection Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass-panel rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs text-emerald-300/70">
              {t('ফেসবুক পেজ ও মেসেঞ্জার এপিআই', 'Facebook Page & Messenger API')}
            </div>
            <div className="text-base font-semibold text-white mt-1">
              {status.messengerConnected
                ? `${t('সংযুক্ত', 'Connected')}: ${status.messengerPageName || status.messengerPageId}`
                : status.messengerTokenConfigured
                  ? t('টোকেন সেভ আছে — লাইভ যাচাই বাকি', 'Token saved — live check pending')
                  : t('বিচ্ছিন্ন (ক্রেডেনশিয়াল প্রয়োজন)', 'Disconnected (credentials needed)')}
            </div>
          </div>
          <span
            className={`text-xs font-semibold ${
              status.messengerConnected ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {status.messengerConnected ? t('সক্রিয়', 'Active') : t('সংযুক্ত নয়', 'Not Connected')}
          </span>
        </div>

        <div className="glass-panel rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs text-emerald-300/70">
              {t('হোয়াটসঅ্যাপ বিজনেস ক্লাউড এপিআই', 'WhatsApp Business Cloud API')}
            </div>
            <div className="text-base font-semibold text-white mt-1">
              {status.whatsappConnected
                ? `${t('সংযুক্ত', 'Connected')}: ${
                    status.whatsappDisplayPhone || status.whatsappPhoneNumberId
                  }`
                : status.whatsappTokenConfigured
                  ? t('টোকেন সেভ আছে — লাইভ যাচাই বাকি', 'Token saved — live check pending')
                  : t('বিচ্ছিন্ন (ক্রেডেনশিয়াল প্রয়োজন)', 'Disconnected (credentials needed)')}
            </div>
          </div>
          <span
            className={`text-xs font-semibold ${
              status.whatsappConnected ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {status.whatsappConnected ? t('সক্রিয়', 'Active') : t('সংযুক্ত নয়', 'Not Connected')}
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {testBanner && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-4 py-3 text-sm text-emerald-100">
          {testBanner}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleSave} className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b border-emerald-400/15">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">
              {t('অফিশিয়াল Meta API ক্রেডেনশিয়াল', 'Official Meta API Credentials')}
            </h3>
          </div>

          <div className="glass-surface rounded-xl p-4 space-y-3">
            <div>
              <label className="block text-xs text-emerald-300/75 mb-1">
                {t(
                  'Webhook Callback URL (Meta Developer Portal-এ দিন)',
                  'Webhook Callback URL (paste in Meta Developer Portal)'
                )}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={status.webhookUrl}
                  className="flex-1 glass-input rounded-lg px-3 py-2 text-xs font-mono-num text-emerald-100"
                />
                <button
                  type="button"
                  onClick={() => copyValue(status.webhookUrl, 'url')}
                  className="p-2 rounded-lg glass-panel hover:border-emerald-400/40 text-emerald-200 cursor-pointer"
                >
                  {copiedField === 'url' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs text-emerald-300/75 mb-1">Webhook Verify Token</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.metaVerifyToken}
                  onChange={(e) => setForm({ ...form, metaVerifyToken: e.target.value })}
                  className="flex-1 glass-input rounded-lg px-3 py-2 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() => copyValue(form.metaVerifyToken, 'verify')}
                  className="p-2 rounded-lg glass-panel hover:border-emerald-400/40 text-emerald-200 cursor-pointer"
                >
                  {copiedField === 'verify' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">Meta App ID</label>
              <input
                type="text"
                value={form.metaAppId}
                onChange={(e) => setForm({ ...form, metaAppId: e.target.value })}
                placeholder="123456789012345"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs text-emerald-200/85 mb-1.5">
                Meta App Secret {status.metaAppSecretConfigured ? t('(সংরক্ষিত আছে)', '(Saved)') : ''}
              </label>
              <input
                type="password"
                value={form.metaAppSecret}
                onChange={(e) => setForm({ ...form, metaAppSecret: e.target.value })}
                placeholder={
                  status.metaAppSecretConfigured
                    ? t('পরিবর্তন করতে নতুন দিন', 'Enter new secret to replace')
                    : t('App Secret লিখুন', 'Enter App Secret')
                }
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-emerald-400/15 space-y-3">
            <h4 className="text-sm font-semibold text-emerald-200 flex items-center gap-2">
              <Link2 className="w-4 h-4" />
              <span>{t('ফেসবুক মেসেঞ্জার কনফিগারেশন', 'Facebook Messenger Configuration')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-emerald-200/85 mb-1.5">Facebook Page ID</label>
                <input
                  type="text"
                  value={form.messengerPageId}
                  onChange={(e) => setForm({ ...form, messengerPageId: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs text-emerald-200/85 mb-1.5">
                  Page Access Token {status.messengerTokenConfigured ? t('(সংরক্ষিত)', '(Saved)') : ''}
                </label>
                <input
                  type="password"
                  value={form.messengerAccessToken}
                  onChange={(e) => setForm({ ...form, messengerAccessToken: e.target.value })}
                  placeholder={
                    status.messengerTokenConfigured ? t('নতুন টোকেন দিন', 'Enter new token') : 'EAAG...'
                  }
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-emerald-400/15 space-y-3">
            <h4 className="text-sm font-semibold text-emerald-200 flex items-center gap-2">
              <Link2 className="w-4 h-4" />
              <span>{t('হোয়াটসঅ্যাপ বিজনেস ক্লাউড API', 'WhatsApp Business Cloud API')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-emerald-200/85 mb-1.5">Phone Number ID</label>
                <input
                  type="text"
                  value={form.whatsappPhoneNumberId}
                  onChange={(e) => setForm({ ...form, whatsappPhoneNumberId: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs text-emerald-200/85 mb-1.5">WABA ID</label>
                <input
                  type="text"
                  value={form.whatsappBusinessAccountId}
                  onChange={(e) => setForm({ ...form, whatsappBusinessAccountId: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-emerald-200/85 mb-1.5">
                  WhatsApp System User Access Token{' '}
                  {status.whatsappTokenConfigured ? t('(সংরক্ষিত)', '(Saved)') : ''}
                </label>
                <input
                  type="password"
                  value={form.whatsappAccessToken}
                  onChange={(e) => setForm({ ...form, whatsappAccessToken: e.target.value })}
                  placeholder={
                    status.whatsappTokenConfigured ? t('নতুন টোকেন দিন', 'Enter new token') : 'EAAG...'
                  }
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
              </div>
            </div>
          </div>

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
                  : t('ক্রেডেনশিয়াল সেভ করুন', 'Save Credentials')}
              </span>
            </button>
          </div>
        </form>

        {/* Webhook & Error Logs */}
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-300" />
              <h3 className="text-base font-semibold text-white">
                {t('ওয়েবহুক ও ত্রুটি লগ', 'Webhook & Error Logs')}
              </h3>
            </div>
            <button
              type="button"
              onClick={loadIntegrations}
              className="text-xs text-emerald-300 hover:text-emerald-200 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('রিফ্রেশ', 'Refresh')}</span>
            </button>
          </div>

          {logs.length === 0 ? (
            <div className="py-12 text-center text-xs text-emerald-300/65">
              {t('কোনো ওয়েবহুক বা এপিআই ত্রুটি লগ নেই।', 'No webhook or API error logs yet.')}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
              {logs.map((log) => (
                <div key={log.id} className="glass-surface rounded-xl p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between text-emerald-300/70 font-mono-num">
                    <span>
                      {log.platform} · {log.eventType}
                    </span>
                    <span>{formatDateTimeLocale(log.timestamp, lang)}</span>
                  </div>
                  <div className="text-rose-200 font-medium">{log.message}</div>
                  {log.details && (
                    <div className="text-[11px] text-emerald-200/65 break-all">{log.details}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
