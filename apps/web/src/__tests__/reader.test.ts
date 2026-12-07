import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESETS } from '@quire/shared';
import { sentenceAround, sentenceSpan, wordBounds } from '../reader/textAt';
import { readerCss } from '../reader/readerCss';
import { classifyGesture, dragOffset, swipeDirection } from '../reader/swipe';

describe('word lookup helpers', () => {
  const text = 'It is a way I have of driving off the spleen and regulating the circulation. Whenever I find myself growing grim, I go.';
  it('finds word bounds around an offset', () => {
    const i = text.indexOf('spleen') + 2;
    const b = wordBounds(text, i, 'en')!;
    expect(text.slice(b[0], b[1])).toBe('spleen');
    expect(wordBounds(text, text.indexOf('.'), 'en')).toBeNull();
  });
  it('finds the sentence around an offset', () => {
    expect(sentenceAround(text, text.indexOf('spleen'), 'en')).toBe('It is a way I have of driving off the spleen and regulating the circulation.');
    expect(sentenceAround(text, text.indexOf('grim'), 'en')).toBe('Whenever I find myself growing grim, I go.');
  });
  it('gives a trimmed sentence span for highlighting', () => {
    const t = '  First one.  Second one here.  ';
    const [a, b] = sentenceSpan(t, t.indexOf('here'), 'en');
    expect(t.slice(a, b)).toBe('Second one here.');
  });
  it('handles Czech diacritics', () => {
    const cz = 'Byl pozdní večer, první máj.';
    const b = wordBounds(cz, cz.indexOf('večer') + 1, 'cs')!;
    expect(cz.slice(b[0], b[1])).toBe('večer');
  });
});

describe('reader CSS', () => {
  it('reflects preset settings', () => {
    const css = readerCss({ ...DEFAULT_PRESETS[0]!.settings, fontSize: 23, align: 'justify' });
    expect(css).toContain('font-size: 23px');
    expect(css).toContain('text-align: justify !important');
    expect(css).toContain('#121316');
  });
  it('leaves publisher fonts alone when override is off', () => {
    const css = readerCss({ ...DEFAULT_PRESETS[0]!.settings, overridePublisher: false });
    expect(css).not.toContain('font-family: \'Literata Variable\', \'Literata\', Georgia, serif !important');
  });
});

describe('swipe to turn pages', () => {
  it('waits for the finger to move before deciding', () => {
    expect(classifyGesture(4, 3)).toBeNull();
    expect(classifyGesture(-40, 6)).toBe('swipe');
    expect(classifyGesture(12, 30)).toBe('other');
  });
  it('turns on a long drag or a quick flick, in the right direction', () => {
    expect(swipeDirection(-120, 400, 400)).toBe(1);
    expect(swipeDirection(120, 400, 400)).toBe(-1);
    expect(swipeDirection(-40, 400, 400)).toBe(0);
    expect(swipeDirection(-40, 60, 400)).toBe(1);
    expect(swipeDirection(-20, 20, 400)).toBe(0);
  });
  it('resists dragging past the first or last page', () => {
    expect(dragOffset(-100, true)).toBe(-100);
    expect(dragOffset(-100, false)).toBe(-25);
  });
});
