import { createContext, useContext, useState, type ReactNode } from 'react';
import type { OrderStatus } from '../../shared/types';

export type AppLanguage = 'bn' | 'en';

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  t: (bn: string, en: string) => string;
}

const STORAGE_KEY = 'alpona_ui_lang';

function readInitialLanguage(): AppLanguage {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'bn') return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'bn';
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'bn',
  setLang: () => {},
  t: (bn) => bn,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLanguage);

  function setLang(next: AppLanguage) {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next === 'en' ? 'en' : 'bn';
    } catch {
      // Ignore storage errors
    }
  }

  function t(bn: string, en: string): string {
    return lang === 'en' ? en : bn;
  }

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useI18n(): LanguageContextValue {
  return useContext(LanguageContext);
}

export function formatDateTimeLocale(iso: string, lang: AppLanguage): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(lang === 'en' ? 'en-US' : 'bn-BD', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function getOrderStatusLabel(status: OrderStatus | string, lang: AppLanguage): string {
  if (lang === 'en') return status;
  const map: Record<string, string> = {
    New: 'নতুন অর্ডার',
    'Pending Confirmation': 'নিশ্চিতকরণ অপেক্ষমাণ',
    Confirmed: 'নিশ্চিতকৃত',
    Processing: 'প্রক্রিয়াধীন',
    Shipped: 'পাঠানো হয়েছে',
    Delivered: 'ডেলিভারি সম্পন্ন',
    Cancelled: 'বাতিল',
  };
  return map[status] || status;
}

export function getPlatformLabel(platform: string, lang: AppLanguage): string {
  if (lang === 'en') {
    const mapEn: Record<string, string> = {
      messenger: 'Messenger',
      whatsapp: 'WhatsApp',
      testing: 'AI Testing',
      manual: 'Manual',
    };
    return mapEn[platform] || platform;
  }
  const mapBn: Record<string, string> = {
    messenger: 'মেসেঞ্জার',
    whatsapp: 'হোয়াটসঅ্যাপ',
    testing: 'এআই টেস্টিং',
    manual: 'ম্যানুয়াল',
  };
  return mapBn[platform] || platform;
}
