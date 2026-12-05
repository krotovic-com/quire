/** ISO 639-1 code → English name and native name. */
export const LANGUAGES: Record<string, { name: string; native: string }> = {
  cs: { name: 'Czech', native: 'Čeština' },
  sk: { name: 'Slovak', native: 'Slovenčina' },
  en: { name: 'English', native: 'English' },
  de: { name: 'German', native: 'Deutsch' },
  fr: { name: 'French', native: 'Français' },
  es: { name: 'Spanish', native: 'Español' },
  it: { name: 'Italian', native: 'Italiano' },
  pt: { name: 'Portuguese', native: 'Português' },
  nl: { name: 'Dutch', native: 'Nederlands' },
  pl: { name: 'Polish', native: 'Polski' },
  ru: { name: 'Russian', native: 'Русский' },
  uk: { name: 'Ukrainian', native: 'Українська' },
  sv: { name: 'Swedish', native: 'Svenska' },
  da: { name: 'Danish', native: 'Dansk' },
  nb: { name: 'Norwegian', native: 'Norsk' },
  fi: { name: 'Finnish', native: 'Suomi' },
  hu: { name: 'Hungarian', native: 'Magyar' },
  ro: { name: 'Romanian', native: 'Română' },
  el: { name: 'Greek', native: 'Ελληνικά' },
  tr: { name: 'Turkish', native: 'Türkçe' },
  ja: { name: 'Japanese', native: '日本語' },
  zh: { name: 'Chinese', native: '中文' },
  ko: { name: 'Korean', native: '한국어' },
  la: { name: 'Latin', native: 'Latina' },
};

/** Normalise "en-US", "eng", "English" etc. to a 2-letter code where we can. */
export function normalizeLanguage(input: string | null | undefined): string | undefined {
  if (!input) return undefined;
  const v = input.trim().toLowerCase();
  if (!v) return undefined;
  const base = v.split(/[-_]/)[0]!;
  if (base.length === 2) return base;
  const three: Record<string, string> = {
    ces: 'cs', cze: 'cs', slk: 'sk', slo: 'sk', eng: 'en', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', spa: 'es', ita: 'it',
    por: 'pt', nld: 'nl', dut: 'nl', pol: 'pl', rus: 'ru', ukr: 'uk', swe: 'sv', dan: 'da', nob: 'nb', nor: 'nb', fin: 'fi',
    hun: 'hu', ron: 'ro', rum: 'ro', ell: 'el', gre: 'el', tur: 'tr', jpn: 'ja', cmn: 'zh', zho: 'zh', chi: 'zh', kor: 'ko', lat: 'la',
  };
  if (three[base]) return three[base];
  const byName = Object.entries(LANGUAGES).find(([, l]) => l.name.toLowerCase() === v || l.native.toLowerCase() === v);
  return byName?.[0];
}

export function languageName(code: string | null | undefined): string {
  if (!code) return 'Unknown';
  return LANGUAGES[code]?.name ?? code;
}
