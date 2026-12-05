import type { PresetSettings } from '@quire/shared';
import { THEME_COLORS, fontStack } from '@quire/shared';

/** CSS injected into each EPUB section. With "override publisher styles" on, it wins over the book's own CSS. */
export function readerCss(s: PresetSettings): string {
  const t = THEME_COLORS[s.theme];
  const imp = s.overridePublisher ? ' !important' : '';
  return `
html, body { background: ${t.page} !important; color: ${t.ink} !important; }
body { font-size: ${s.fontSize}px !important; -webkit-text-size-adjust: none; }
body, p, div, li, span, blockquote, td { line-height: ${s.lineHeight}${imp}; }
${s.overridePublisher ? `body, p, div, li, span, blockquote, td, h1, h2, h3, h4, h5, h6 { font-family: ${fontStack(s.font)} !important; color: inherit !important; }` : `body { font-family: ${fontStack(s.font)}; }`}
p, li, blockquote { text-align: ${s.align}${imp}; hyphens: auto; -webkit-hyphens: auto; }
a { color: ${s.theme === 'dark' ? '#A5B4FC' : '#4338CA'} !important; }
img, svg, video { max-width: 100% !important; height: auto; }
::selection { background: ${t.hl}; }
.quire-hl { background: ${t.hl}; border-radius: 3px; }
* { -webkit-touch-callout: none; }
`;
}
