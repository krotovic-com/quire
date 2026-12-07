import { useId, useMemo, useState, type InputHTMLAttributes } from 'react';
import { useT } from '../lib/i18n';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Splits "A, B, Be" into the finished parts ["A", "B"] and the part being typed ("Be"). */
export function splitList(value: string): { done: string[]; current: string } {
  const parts = value.split(',');
  const current = parts.pop() ?? '';
  return { done: parts.map((p) => p.trim()).filter(Boolean), current: current.trim() };
}

/**
 * Suggestions for what is being typed, best first: values that start with it, then values containing it.
 * Leaves out the value already typed in full and, for lists, values already in the list.
 */
export function suggest(options: string[], value: string, list: boolean, max = 8): string[] {
  const { done, current } = list ? splitList(value) : { done: [], current: value.trim() };
  const q = fold(current);
  const taken = new Set(done.map(fold));
  const starts: string[] = [];
  const contains: string[] = [];
  for (const o of options) {
    const f = fold(o);
    if (taken.has(f) || f === q) continue;
    if (!q || f.startsWith(q) || f.split(/[\s\-.]+/).some((w) => w.startsWith(q))) starts.push(o);
    else if (f.includes(q)) contains.push(o);
    if (starts.length >= max) break;
  }
  return [...starts, ...contains].slice(0, max);
}

/** The value after picking a suggestion. Lists keep the other entries and get ", " ready for the next. */
export function applySuggestion(value: string, pick: string, list: boolean): string {
  if (!list) return pick;
  return [...splitList(value).done, pick].join(', ') + ', ';
}

function Highlight({ text, query }: { text: string; query: string }) {
  const i = query ? fold(text).indexOf(fold(query)) : -1;
  // Folding can change length only for unusual characters; fall back to plain text then.
  if (i < 0 || fold(text).length !== text.length) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + query.length)}</mark>{text.slice(i + query.length)}</>;
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'list'> & {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  /** Comma separated list: suggest for the entry being typed. */
  list?: boolean;
};

/** Text input that offers values used elsewhere in the library. */
export function Autocomplete({ value, onChange, options, list = false, className, ...rest }: Props) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const items = useMemo(() => (open ? suggest(options, value, list) : []), [open, options, value, list]);
  const query = list ? splitList(value).current : value.trim();
  const shown = open && items.length > 0;

  const pick = (v: string) => { onChange(applySuggestion(value, v, list)); setActive(-1); setOpen(list); };

  return (
    <div className="combo">
      <input
        {...rest}
        className={className ?? 'input'}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActive(-1); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!open) { setOpen(true); return; }
            if (!items.length) return;
            e.preventDefault();
            const n = items.length;
            const down = e.key === 'ArrowDown';
            setActive((a) => (down ? (a >= n - 1 ? 0 : a + 1) : (a <= 0 ? n - 1 : a - 1)));
          } else if (e.key === 'Enter' && shown && active >= 0) {
            e.preventDefault();
            pick(items[active]!);
          } else if (e.key === 'Tab' && shown && active >= 0) {
            pick(items[active]!);
          } else if (e.key === 'Escape' && shown) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {shown && (
        <ul className="combo-list" role="listbox" id={`${id}-list`} aria-label={t('book.suggestions')}>
          {items.map((o, i) => (
            <li key={o} id={`${id}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
              <Highlight text={o} query={query} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
