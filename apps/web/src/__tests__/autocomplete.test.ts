import { describe, expect, it } from 'vitest';
import { applySuggestion, splitList, suggest } from '../components/Autocomplete';

const AUTHORS = ['Terry Pratchett', 'Neil Gaiman', 'Karel Čapek', 'Josef Čapek', 'Stephen King'];

describe('metadata autocomplete', () => {
  it('suggests for the whole value of a single field, prefix and word matches first', () => {
    expect(suggest(['Discworld', 'Witcher', 'The Dark Tower'], 'dark', false)).toEqual(['The Dark Tower']);
    expect(suggest(['Mistborn', 'Discworld'], 'is', false)).toEqual(['Mistborn', 'Discworld']);
    expect(suggest(['Discworld'], 'Discworld', false)).toEqual([]);
    expect(suggest(['A', 'B'], '', false)).toEqual(['A', 'B']);
  });

  it('ignores case and diacritics', () => {
    expect(suggest(AUTHORS, 'capek', false)).toEqual(['Karel Čapek', 'Josef Čapek']);
  });

  it('suggests for the entry being typed in a comma separated list, skipping ones already in it', () => {
    expect(splitList('Karel Čapek, Jo')).toEqual({ done: ['Karel Čapek'], current: 'Jo' });
    expect(suggest(AUTHORS, 'Karel Čapek, ča', true)).toEqual(['Josef Čapek']);
    expect(suggest(AUTHORS, 'Terry Pratchett, ', true)).not.toContain('Terry Pratchett');
  });

  it('replaces only the entry being typed', () => {
    expect(applySuggestion('Karel Čapek, jo', 'Josef Čapek', true)).toBe('Karel Čapek, Josef Čapek, ');
    expect(applySuggestion('disc', 'Discworld', false)).toBe('Discworld');
  });
});
