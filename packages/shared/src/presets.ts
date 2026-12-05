export type ReaderTheme = 'light' | 'sepia' | 'dark';
export type ReaderAlign = 'left' | 'justify';

export interface PresetSettings {
  theme: ReaderTheme;
  font: string;
  fontSize: number;
  lineHeight: number;
  /** Max line width in px. */
  measure: number;
  align: ReaderAlign;
  overridePublisher: boolean;
  /** Comics: fit width or fit page. */
  comicFit: 'width' | 'page';
}

export interface Preset {
  id: string;
  name: string;
  tag: string | null;
  settings: PresetSettings;
  updatedAt: string;
}

export const READER_FONTS = ['Literata', 'Newsreader', 'Atkinson Hyperlegible', 'Inter', 'Georgia', 'System'] as const;

export const THEME_COLORS: Record<ReaderTheme, { page: string; ink: string; muted: string; rule: string; hl: string }> = {
  light: { page: '#FFFFFF', ink: '#1E1F24', muted: '#5B5F6B', rule: '#E3E2DD', hl: '#FDE7BC' },
  sepia: { page: '#F3EBDD', ink: '#3A2E22', muted: '#6B5A45', rule: '#E2D5BF', hl: '#F5CF8A' },
  dark: { page: '#121316', ink: '#D8D6CF', muted: '#9A9CA5', rule: '#2A2C33', hl: '#4A3A14' },
};

export const DEFAULT_PRESETS: { name: string; tag: string | null; settings: PresetSettings }[] = [
  { name: 'Night serif', tag: 'Default', settings: { theme: 'dark', font: 'Literata', fontSize: 21, lineHeight: 1.65, measure: 640, align: 'left', overridePublisher: true, comicFit: 'width' } },
  { name: 'Commute', tag: 'Phone', settings: { theme: 'light', font: 'Atkinson Hyperlegible', fontSize: 19, lineHeight: 1.5, measure: 560, align: 'left', overridePublisher: true, comicFit: 'width' } },
  { name: 'Sunday sepia', tag: 'Tablet', settings: { theme: 'sepia', font: 'Newsreader', fontSize: 22, lineHeight: 1.75, measure: 680, align: 'justify', overridePublisher: true, comicFit: 'width' } },
  { name: 'Comics', tag: 'Comics', settings: { theme: 'dark', font: 'Inter', fontSize: 18, lineHeight: 1.5, measure: 720, align: 'left', overridePublisher: false, comicFit: 'width' } },
];

export function fontStack(font: string): string {
  switch (font) {
    case 'Literata': return "'Literata Variable', 'Literata', Georgia, serif";
    case 'Newsreader': return "'Newsreader Variable', 'Newsreader', Georgia, serif";
    case 'Atkinson Hyperlegible': return "'Atkinson Hyperlegible', system-ui, sans-serif";
    case 'Inter': return "'Inter Variable', 'Inter', system-ui, sans-serif";
    case 'Georgia': return 'Georgia, serif';
    default: return 'system-ui, sans-serif';
  }
}

export function describePreset(s: PresetSettings): string {
  return `${s.font} ${s.fontSize} · ${s.lineHeight} · ${s.measure <= 580 ? 'narrow' : s.measure >= 700 ? 'wide' : 'medium'}${s.align === 'justify' ? ' · justified' : ''}`;
}
