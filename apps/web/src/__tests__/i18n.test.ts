import { describe, expect, it } from 'vitest';
import { CS_MESSAGES, EN_MESSAGES, PLURAL_SEP, formatMessage, placeholders, translationSources } from '@quire/shared';
import { makeErrorText, makeT } from '../lib/i18n';
import { ApiError } from '../lib/api';

const base = (k: string) => k.split(PLURAL_SEP)[0]!;

describe('UI messages', () => {
  it('picks Czech plural forms and formats numbers for the language', () => {
    const t = makeT('cs', CS_MESSAGES);
    expect(t('library.titles', { count: 1 })).toBe('1 titul');
    expect(t('library.titles', { count: 3 })).toBe('3 tituly');
    expect(t('library.titles', { count: 5 })).toBe('5 titulů');
    expect(t('library.titles', { count: 0 })).toBe('0 titulů');
    expect(t('dict.entries', { count: 12345 })).toBe('12 345 hesel');
    const en = makeT('en', EN_MESSAGES);
    expect(en('library.titles', { count: 1 })).toBe('1 title');
    expect(en('library.titles', { count: 2 })).toBe('2 titles');
    expect(en('dict.entries', { count: 12345 })).toBe('12,345 entries');
  });

  it('falls back to English for keys a translation lacks', () => {
    const t = makeT('pl', { 'nav.settings': 'Ustawienia' });
    expect(t('nav.settings')).toBe('Ustawienia');
    expect(t('nav.upload')).toBe('Upload');
    // Polish "few" is missing too: English plural rules apply to the English text.
    expect(t('library.titles', { count: 3 })).toBe('3 titles');
    expect(formatMessage('en', [EN_MESSAGES], 'no.such.key')).toBe('no.such.key');
  });

  it('has a Czech string for every English one, with the same placeholders', () => {
    const enBases = new Set(Object.keys(EN_MESSAGES).map(base));
    for (const [k, v] of Object.entries(CS_MESSAGES)) {
      expect(enBases.has(base(k)), `unexpected Czech key ${k}`).toBe(true);
      const src = (EN_MESSAGES as Record<string, string>)[k] ?? (EN_MESSAGES as Record<string, string>)[`${base(k)}${PLURAL_SEP}other`]!;
      expect(placeholders(v), k).toEqual(placeholders(src));
    }
    for (const s of translationSources('cs')) expect(CS_MESSAGES[s.key], s.key).toBeTruthy();
  });

  it('shows server errors in the UI language', () => {
    const errorText = makeErrorText(makeT('cs', CS_MESSAGES));
    expect(errorText(new ApiError(401, 'Wrong username or password.'))).toBe('Špatné uživatelské jméno nebo heslo.');
    expect(errorText(new ApiError(0, 'Upload failed. Check your connection.'))).toBe('Server Quire není dostupný. Zkontrolujte připojení.');
    expect(errorText(new Error('Something unexpected'))).toBe('Something unexpected');
  });
});
