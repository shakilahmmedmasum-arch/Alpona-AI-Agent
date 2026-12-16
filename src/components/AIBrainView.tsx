import { useEffect, useState, type FormEvent } from 'react';
import { Brain, Plus, Save, Trash2, CheckCircle2 } from 'lucide-react';
import type { AIBrainConfig, FAQItem } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { syncWorkspaceSnapshotFromServer } from '../lib/localBackup';

export function AIBrainView() {
  const { t } = useI18n();
  const [config, setConfig] = useState<AIBrainConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');

  async function loadConfig() {
    setLoading(true);
    try {
      const res = await apiFetch<{ aiBrain: AIBrainConfig }>('/api/ai-brain');
      setConfig(res.aiBrain);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('এআই ব্রেইন তথ্য লোড করা যায়নি।', 'Failed to load AI Brain config.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadConfig();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setError('');
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ aiBrain: AIBrainConfig }>('/api/ai-brain', {
        method: 'PUT',
        body: JSON.stringify(config),
      });
      setConfig(res.aiBrain);
      setSavedNotice(true);
      syncWorkspaceSnapshotFromServer();
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('সেভ করা যায়নি।', 'Failed to save.'));
    } finally {
      setSaving(false);
    }
  }

  function addFaq() {
    if (!config) return;
    const item: FAQItem = {
      id: `faq_${Date.now()}`,
      question: '',
      answer: '',
    };
    setConfig({ ...config, faqs: [...config.faqs, item] });
  }

  function updateFaq(id: string, field: 'question' | 'answer', value: string) {
    if (!config) return;
    setConfig({
      ...config,
      faqs: config.faqs.map((f) => (f.id === id ? { ...f, [field]: value } : f)),
    });
  }

  function removeFaq(id: string) {
    if (!config) return;
    setConfig({
      ...config,
      faqs: config.faqs.filter((f) => f.id !== id),
    });
  }

  if (loading || !config) {
    return <div className="glass-panel rounded-2xl p-8 h-96 animate-pulse" />;
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('এআই ব্রেইন ও নির্দেশনা', 'AI Brain & Instructions')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'প্রোডাক্ট সেন্টার, দাম, স্টক, পাইকারি নীতিমালা ও বিক্রয় কৌশল অনুযায়ী এআই-এর বুদ্ধিমত্তা নিয়ন্ত্রণ করুন',
              'Control AI intelligence using Product Center data, pricing, stock, wholesale rules, and sales scripts'
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {savedNotice && (
            <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              {t('সংরক্ষিত হয়েছে', 'Saved')}
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving ? t('সংরক্ষণ হচ্ছে...', 'Saving...') : t('সব নির্দেশনা সেভ করুন', 'Save Instructions')}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-5">
          <div className="glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5 pb-3 border-b border-emerald-400/15">
              <Brain className="w-5 h-5 text-emerald-400" />
              <h3 className="text-base font-semibold text-white">
                {t('বিক্রয় প্রতিনিধির ব্যক্তিত্ব ও নির্দেশনা', 'Sales Representative Persona & Rules')}
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                  {t('এআই সেলস প্রতিনিধির নাম', 'AI Sales Representative Name')}
                </label>
                <input
                  type="text"
                  value={config.personaName}
                  onChange={(e) => setConfig({ ...config, personaName: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                  {t('একসাথে কয়টি ছবি পাঠাবে (Batch Size)', 'Photos Per Batch (Batch Size)')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={config.imageBatchSize}
                  onChange={(e) => setConfig({ ...config, imageBatchSize: Number(e.target.value) })}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                />
                <p className="text-[11px] text-emerald-300/65 mt-1">
                  {t(
                    'কোনো পণ্যের সব ছবি ৩০টি করে (১–১০০) ব্যাচে পাঠানো হবে এবং ক্রেতাকে পছন্দ করতে বলা হবে।',
                    'Sends all photos of a product in sequential batches of 30 (1–100), then invites the customer to choose.'
                  )}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('কথা বলার ধরন (Tone & Style)', 'Tone & Communication Style')}
              </label>
              <textarea
                rows={3}
                value={config.toneInstructions}
                onChange={(e) => setConfig({ ...config, toneInstructions: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('বিক্রয় নির্দেশনা (Sales Workflow Instructions)', 'Sales Workflow Instructions')}
              </label>
              <textarea
                rows={4}
                value={config.salesInstructions}
                onChange={(e) => setConfig({ ...config, salesInstructions: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('পাইকারি ও সর্বনিম্ন অর্ডার নীতিমালা (Wholesale Policies)', 'Wholesale & MOQ Policies')}
              </label>
              <textarea
                rows={3}
                value={config.wholesalePolicies}
                onChange={(e) => setConfig({ ...config, wholesalePolicies: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('ডেলিভারি নীতিমালা', 'Delivery Policies')}
              </label>
              <textarea
                rows={2}
                value={config.deliveryPolicies}
                onChange={(e) => setConfig({ ...config, deliveryPolicies: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                {t('বিশেষ ব্যবসায়িক নিয়ম (Custom Business Rules)', 'Custom Business Rules')}
              </label>
              <textarea
                rows={3}
                value={config.customRules}
                onChange={(e) => setConfig({ ...config, customRules: e.target.value })}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>
          </div>
        </div>

        {/* FAQ Builder */}
        <div className="lg:col-span-5 space-y-5">
          <div className="glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {t('সচরাচর জিজ্ঞাসিত প্রশ্ন (FAQ)', 'Frequently Asked Questions (FAQ)')}
                </h3>
                <p className="text-xs text-emerald-300/65 mt-0.5">
                  {t(
                    'ক্রেতাদের সাধারণ প্রশ্নের সঠিক উত্তর এআই এখান থেকে শিখবে',
                    'AI learns exact answers to common customer questions from here'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={addFaq}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-xs font-medium text-emerald-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('প্রশ্ন যোগ', 'Add FAQ')}</span>
              </button>
            </div>

            {config.faqs.length === 0 ? (
              <div className="py-8 text-center text-sm text-emerald-200/60">
                {t('কোনো FAQ যোগ করা হয়নি।', 'No FAQs added yet.')}
              </div>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {config.faqs.map((faq, idx) => (
                  <div key={faq.id} className="glass-surface rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-emerald-300/75 font-mono-num">
                        {t(`প্রশ্ন #${idx + 1}`, `Question #${idx + 1}`)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFaq(faq.id)}
                        className="text-rose-300/75 hover:text-rose-200 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={faq.question}
                      onChange={(e) => updateFaq(faq.id, 'question', e.target.value)}
                      placeholder={t('ক্রেতার প্রশ্ন লিখুন...', 'Enter customer question...')}
                      className="w-full glass-input rounded-lg px-3 py-2 text-sm"
                    />
                    <textarea
                      rows={2}
                      value={faq.answer}
                      onChange={(e) => updateFaq(faq.id, 'answer', e.target.value)}
                      placeholder={t('এআই-এর উত্তর লিখুন...', 'Enter AI answer...')}
                      className="w-full glass-input rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
