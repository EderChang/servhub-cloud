import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import 'dayjs/locale/en';
import enMessages from './messages';

export type Locale = 'zh-CN' | 'en-US';

export interface LocaleOption {
  value: Locale;
  label: string;
  nativeLabel: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { value: 'zh-CN', label: '简体中文', nativeLabel: '简体中文' },
  { value: 'en-US', label: 'English', nativeLabel: 'English' },
];

const STORAGE_KEY = 'servhub.locale';

export function normalizeLocale(value: unknown, fallback: Locale = 'zh-CN'): Locale {
  if (typeof value !== 'string') return fallback;
  const lowered = value.trim().toLowerCase();
  if (lowered === 'en' || lowered === 'en-us' || lowered === 'en_us') return 'en-US';
  if (lowered === 'zh' || lowered === 'zh-cn' || lowered === 'zh_cn' || lowered === 'zh-hans') return 'zh-CN';
  return fallback;
}

function readStoredLocale(): Locale | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const lowered = raw.trim().toLowerCase();
    if (lowered === 'en' || lowered === 'en-us' || lowered === 'en_us') return 'en-US';
    if (lowered === 'zh' || lowered === 'zh-cn' || lowered === 'zh_cn' || lowered === 'zh-hans') return 'zh-CN';
    return null;
  } catch {
    return null;
  }
}

let currentLocale: Locale = readStoredLocale() || 'zh-CN';
const listeners = new Set<(locale: Locale) => void>();

function applyDocumentLocale(locale: Locale) {
  try {
    document.documentElement.lang = locale === 'en-US' ? 'en' : 'zh-CN';
  } catch {
    // ignore
  }
  dayjs.locale(locale === 'en-US' ? 'en' : 'zh-cn');
}

applyDocumentLocale(currentLocale);

function formatMessage(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = vars[key];
    return value === undefined || value === null ? match : String(value);
  });
}

export function getLocale(): Locale {
  return currentLocale;
}

/** Translate a source (zh-CN) string into the active locale. */
export function translate(text: string, vars?: Record<string, string | number>): string {
  if (!text) return text;
  if (currentLocale === 'en-US') {
    const translated = enMessages[text];
    return formatMessage(translated ?? text, vars);
  }
  return formatMessage(text, vars);
}

function applyLocale(next: Locale, persist: boolean) {
  const previous = currentLocale;
  currentLocale = next;
  applyDocumentLocale(next);
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }
  if (previous !== next) {
    listeners.forEach((listener) => {
      try {
        listener(next);
      } catch {
        // ignore listener errors
      }
    });
  }
}

/** Change the active language. Persists to localStorage by default (user preference). */
export function setLocale(next: Locale | string, options: { persist?: boolean } = {}): Locale {
  const normalized = normalizeLocale(next, 'zh-CN');
  applyLocale(normalized, options.persist !== false);
  return normalized;
}

/** Apply the backend default language only when the visitor has no local preference. */
export function applyDefaultLocale(next: Locale | string) {
  if (readStoredLocale()) return;
  applyLocale(normalizeLocale(next, 'zh-CN'), false);
}

export function hasStoredLocaleOverride(): boolean {
  return readStoredLocale() !== null;
}

interface LocaleContextValue {
  locale: Locale;
  setLocale: (next: Locale | string, options?: { persist?: boolean }) => Locale;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: currentLocale,
  setLocale: (next, options) => setLocale(next, options),
});

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(currentLocale);

  useEffect(() => {
    const listener = (next: Locale) => setLocaleState(next);
    listeners.add(listener);
    setLocaleState(currentLocale);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  // Sync the instance default language from the public branding endpoint.
  useEffect(() => {
    if (hasStoredLocaleOverride()) return;
    let active = true;
    import('../api')
      .then(({ settingsApi }) => settingsApi.public())
      .then((settings) => {
        if (!active || !settings) return;
        const configured = settings['site.language'];
        if (typeof configured === 'string' && configured.trim()) {
          applyDefaultLocale(configured);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const changeLocale = useCallback((next: Locale | string, options?: { persist?: boolean }) => {
    return setLocale(next, options);
  }, []);

  const value = useMemo<LocaleContextValue>(
    () => ({ locale, setLocale: changeLocale }),
    [locale, changeLocale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useI18n() {
  const { locale, setLocale: changeLocale } = useContext(LocaleContext);
  const t = useCallback(
    (text: string, vars?: Record<string, string | number>) => translate(text, vars),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale],
  );
  return { locale, setLocale: changeLocale, t };
}
