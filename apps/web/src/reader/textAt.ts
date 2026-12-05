/** Find the word (and its sentence) under a point inside a document, for long-press lookup. */
export interface WordHit {
  word: string;
  sentence: string | null;
  range: Range;
  /** The sentence as a DOM range, for "Highlight" from the look-up card. */
  sentenceRange: Range | null;
}

function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }
  return null;
}

const isWordChar = (s: string) => /[\p{L}\p{N}'’-]/u.test(s);

export function wordBounds(text: string, offset: number, lang?: string): [number, number] | null {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(lang, { granularity: 'word' });
    for (const s of seg.segment(text)) {
      if (offset >= s.index && offset < s.index + s.segment.length) {
        return s.isWordLike ? [s.index, s.index + s.segment.length] : null;
      }
    }
    return null;
  }
  let a = offset;
  let b = offset;
  while (a > 0 && isWordChar(text[a - 1]!)) a--;
  while (b < text.length && isWordChar(text[b]!)) b++;
  return b > a ? [a, b] : null;
}

/** [start, end) of the sentence around a character offset, whitespace trimmed. */
export function sentenceSpan(text: string, offset: number, lang?: string): [number, number] {
  let a = 0;
  let b = text.length;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(lang, { granularity: 'sentence' });
    for (const s of seg.segment(text)) if (offset >= s.index && offset < s.index + s.segment.length) { a = s.index; b = s.index + s.segment.length; break; }
  } else {
    a = Math.max(text.lastIndexOf('.', offset - 1), text.lastIndexOf('!', offset - 1), text.lastIndexOf('?', offset - 1)) + 1;
    const ends = ['.', '!', '?'].map((c) => text.indexOf(c, offset)).filter((i) => i >= 0);
    b = ends.length ? Math.min(...ends) + 1 : text.length;
  }
  while (a < b && /\s/.test(text[a]!)) a++;
  while (b > a && /\s/.test(text[b - 1]!)) b--;
  return [a, b];
}

/** The sentence around a character offset in a block's text. */
export function sentenceAround(text: string, offset: number, lang?: string): string {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(lang, { granularity: 'sentence' });
    for (const s of seg.segment(text)) if (offset >= s.index && offset < s.index + s.segment.length) return s.segment.trim();
  }
  const start = Math.max(text.lastIndexOf('.', offset - 1), text.lastIndexOf('!', offset - 1), text.lastIndexOf('?', offset - 1)) + 1;
  const ends = ['.', '!', '?'].map((c) => text.indexOf(c, offset)).filter((i) => i >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(start, end).trim();
}

const BLOCK = /^(P|DIV|LI|BLOCKQUOTE|H[1-6]|TD|DD|DT|SECTION|ARTICLE|BODY)$/;

export function wordAtPoint(doc: Document, x: number, y: number, lang?: string): WordHit | null {
  const caret = caretAt(doc, x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return null;
  const text = caret.node.textContent ?? '';
  // caret can land just after the last letter; nudge back one.
  let b = wordBounds(text, caret.offset, lang) ?? (caret.offset > 0 ? wordBounds(text, caret.offset - 1, lang) : null);
  if (!b) return null;
  const range = doc.createRange();
  range.setStart(caret.node, b[0]);
  range.setEnd(caret.node, b[1]);
  // Make sure the point is really over the word, not just nearest to it.
  const rect = range.getBoundingClientRect();
  if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return null;
  let block: Node | null = caret.node.parentNode;
  while (block && block.nodeType === Node.ELEMENT_NODE && !BLOCK.test((block as Element).tagName.toUpperCase())) block = block.parentNode;
  let sentence: string | null = null;
  let sentenceRange: Range | null = null;
  if (block) {
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let full = '';
    let at = -1;
    const nodes: { node: Node; start: number }[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === caret.node) at = full.length + b[0];
      nodes.push({ node: n, start: full.length });
      full += n.textContent ?? '';
    }
    if (at >= 0) {
      const [sa, sb] = sentenceSpan(full, Math.min(at, full.length - 1), lang);
      sentence = full.slice(sa, sb).replace(/\s+/g, ' ').slice(0, 600);
      const locate = (pos: number, end: boolean) => {
        for (let i = nodes.length - 1; i >= 0; i--) {
          const n = nodes[i]!;
          if (end ? pos > n.start : pos >= n.start) return { node: n.node, offset: Math.min(pos - n.start, n.node.textContent?.length ?? 0) };
        }
        return null;
      };
      const from = locate(sa, false);
      const to = locate(sb, true);
      if (from && to) {
        sentenceRange = doc.createRange();
        sentenceRange.setStart(from.node, from.offset);
        sentenceRange.setEnd(to.node, to.offset);
      }
    }
  }
  return { word: text.slice(b[0], b[1]), sentence, range, sentenceRange };
}
