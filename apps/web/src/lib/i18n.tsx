import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BUNDLED_UI_LANGUAGES, EN_MESSAGES, SERVER_ERROR_KEYS, formatMessage, isBundledUiLanguage,
  type MessageKey, type MessageVars, type Messages,
} from '@quire/shared';
import { api, ApiError } from './api';
import { useInfo, useMe, useSettings } from './hooks';

export type T = (key: MessageKey, vars?: MessageVars) => string;

export interface I18n {
  /** The UI language in use (BCP 47, e.g. "cs"). */
  lang: string;
  t: T;
  /** Translate an error for display: known server errors get their translated text. */
  errorText: (err: unknown) => string;
  /** AI translation of this language is still being generated; English shows meanwhile. */
  translating: boolean;
}

const LAST_LANG = 'quire.uiLang';
const cacheKey = (lang: string) => `quire.uiMessages.${lang}`;

function readCache(lang: string): Messages | undefined {
  try { const s = localStorage.getItem(cacheKey(lang)); return s ? (JSON.parse(s) as Messages) : undefined; } catch { return undefined; }
}

export function makeT(lang: string, messages: Messages | undefined): T {
  const catalogs = messages && messages !== EN_MESSAGES ? [messages, EN_MESSAGES] : [EN_MESSAGES];
  return (key, vars) => formatMessage(lang, catalogs, key, vars);
}

export function makeErrorText(t: T) {
  return (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    const key = SERVER_ERROR_KEYS[msg];
    if (key) return t(key);
    if (msg === 'offline-unsupported') return t('storage.browserCannot');
    if ((err instanceof ApiError && !(err.status >= 400)) || err instanceof TypeError) return t('error.network');
    return msg;
  };
}

const englishT = makeT('en', EN_MESSAGES);
export const I18nCtx = createContext<I18n>({ lang: 'en', t: englishT, errorText: makeErrorText(englishT), translating: false });

/** The language the person chose in their profile, else the server's default, else the last one used on this device. */
export function useUiLanguage(): string {
  const me = useMe();
  const info = useInfo();
  const settings = useSettings(!!me.data);
  const chosen = settings.data?.uiLanguage ?? info.data?.defaultLanguage;
  if (chosen) return chosen;
  try { return localStorage.getItem(LAST_LANG) ?? 'en'; } catch { return 'en'; }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const lang = useUiLanguage();
  const bundled = isBundledUiLanguage(lang);
  const remote = useQuery({
    queryKey: ['ui-messages', lang],
    queryFn: () => api.uiMessages(lang),
    enabled: !bundled,
    staleTime: Infinity,
    // Generating a new language takes a minute or two; poll until it's done.
    refetchInterval: (q) => (q.state.data?.status === 'pending' ? 4000 : false),
  });

  const messages: Messages | undefined = bundled
    ? BUNDLED_UI_LANGUAGES[lang]
    : remote.data && Object.keys(remote.data.messages).length ? remote.data.messages : readCache(lang);

  useEffect(() => {
    document.documentElement.lang = lang;
    try { localStorage.setItem(LAST_LANG, lang); } catch { /* private mode */ }
  }, [lang]);
  useEffect(() => {
    if (!bundled && remote.data && Object.keys(remote.data.messages).length) {
      try { localStorage.setItem(cacheKey(lang), JSON.stringify(remote.data.messages)); } catch { /* quota */ }
    }
  }, [bundled, lang, remote.data]);

  const value = useMemo<I18n>(() => {
    const t = makeT(lang, messages);
    return { lang, t, errorText: makeErrorText(t), translating: !bundled && remote.data?.status === 'pending' };
  }, [lang, messages, bundled, remote.data?.status]);

  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export const useI18n = () => useContext(I18nCtx);
export const useT = () => useContext(I18nCtx).t;

/** Name of a language in the UI language ("němčina" in Czech), falling back to the code. */
export function displayLanguage(code: string, uiLang: string): string {
  try {
    const n = new Intl.DisplayNames([uiLang, 'en'], { type: 'language' }).of(code);
    if (n && n !== code) return n.charAt(0).toLocaleUpperCase(uiLang) + n.slice(1);
  } catch { /* unknown code */ }
  return code;
}

/** A language's own name for itself ("Deutsch"). */
export function nativeLanguage(code: string): string {
  return displayLanguage(code, code);
}

export function timeAgo(t: T, lang: string, iso: string | null): string {
  if (!iso) return t('time.never');
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return t('time.justNow');
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 86400 * 30) return rtf.format(-Math.round(s / 86400), 'day');
  return new Date(iso).toLocaleDateString(lang);
}
