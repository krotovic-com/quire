import type { Preset, PresetSettings, ReaderTheme } from '@quire/shared';
import { READER_FONTS, THEME_COLORS, fontStack } from '@quire/shared';

interface Props {
  presets: Preset[];
  activeId: string | null;
  draft: PresetSettings;
  dirty: boolean;
  comic: boolean;
  onPick(p: Preset): void;
  onChange(patch: Partial<PresetSettings>): void;
  onUpdate(): void;
  onSaveNew(): void;
  onUseForBook(): void;
  busy: boolean;
}

const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } as const;

export function Formatting({ presets, activeId, draft, dirty, comic, onPick, onChange, onUpdate, onSaveNew, onUseForBook, busy }: Props) {
  const active = presets.find((p) => p.id === activeId);
  const step = (k: 'fontSize' | 'lineHeight' | 'measure', d: number, min: number, max: number) =>
    onChange({ [k]: Math.round(Math.min(max, Math.max(min, draft[k] + d)) * 100) / 100 } as Partial<PresetSettings>);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="xs muted">Saved to your account</div>
      <div className="field">Your presets
        <div className="row wrap chips-scroll" style={{ gap: 8 }}>
          {presets.map((p) => <button key={p.id} className="chip pick" aria-pressed={p.id === activeId} onClick={() => onPick(p)}>{p.name}</button>)}
        </div>
      </div>
      <div className="field">Theme
        <div className="row" style={{ gap: 8 }}>
          {(Object.keys(THEME_COLORS) as ReaderTheme[]).map((k) => (
            <button key={k} aria-pressed={draft.theme === k} onClick={() => onChange({ theme: k })}
              style={{ flex: 1, height: 44, borderRadius: 10, background: THEME_COLORS[k].page, color: THEME_COLORS[k].ink, border: draft.theme === k ? '2px solid #4338CA' : '1px solid #E3E2DD', fontSize: 14 }}>
              {k[0]!.toUpperCase() + k.slice(1)}
            </button>
          ))}
        </div>
      </div>
      {comic ? (
        <div className="field">Fit
          <div className="row" style={{ gap: 8 }}>
            <button className="chip pick" aria-pressed={draft.comicFit === 'width'} onClick={() => onChange({ comicFit: 'width' })}>Fit width</button>
            <button className="chip pick" aria-pressed={draft.comicFit === 'page'} onClick={() => onChange({ comicFit: 'page' })}>Whole page</button>
          </div>
        </div>
      ) : (
        <>
          <label className="field">Typeface
            <select className="input" value={draft.font} onChange={(e) => onChange({ font: e.target.value })} style={{ fontFamily: fontStack(draft.font) }}>
              {READER_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          <div style={row}><span className="small">Text size</span>
            <div className="row"><button className="icon-btn sm" aria-label="Smaller text" onClick={() => step('fontSize', -1, 12, 36)}>A−</button><span style={{ width: 28, textAlign: 'center' }}>{draft.fontSize}</span><button className="icon-btn sm" aria-label="Larger text" onClick={() => step('fontSize', 1, 12, 36)}>A+</button></div>
          </div>
          <div style={row}><span className="small">Line spacing</span>
            <div className="row"><button className="icon-btn sm" aria-label="Tighter lines" onClick={() => step('lineHeight', -0.05, 1.1, 2.2)}>−</button><span style={{ width: 36, textAlign: 'center' }}>{draft.lineHeight.toFixed(2)}</span><button className="icon-btn sm" aria-label="Looser lines" onClick={() => step('lineHeight', 0.05, 1.1, 2.2)}>+</button></div>
          </div>
          <div style={row}><span className="small">Line width</span>
            <div className="row"><button className="icon-btn sm" aria-label="Narrower" onClick={() => step('measure', -40, 400, 1100)}>−</button><span style={{ width: 52, textAlign: 'center' }}>{draft.measure}px</span><button className="icon-btn sm" aria-label="Wider" onClick={() => step('measure', 40, 400, 1100)}>+</button></div>
          </div>
          <div style={row}><span className="small">Justify text</span>
            <button className="toggle" role="switch" aria-checked={draft.align === 'justify'} aria-label="Justify text" onClick={() => onChange({ align: draft.align === 'justify' ? 'left' : 'justify' })} />
          </div>
          <div style={row}><span className="small">Override publisher styles</span>
            <button className="toggle" role="switch" aria-checked={draft.overridePublisher} aria-label="Override publisher styles" onClick={() => onChange({ overridePublisher: !draft.overridePublisher })} />
          </div>
        </>
      )}
      {active && <button className="btn primary" disabled={!dirty || busy} onClick={onUpdate}>Update “{active.name}” for all books</button>}
      <div className="row">
        <button className="btn grow" disabled={busy} onClick={onSaveNew}>Save as new preset…</button>
        <button className="btn grow" disabled={busy} onClick={onUseForBook}>Use for this book</button>
      </div>
      <div className="xs muted">Presets apply to every book. “Use for this book” keeps this preset for this title only.</div>
    </div>
  );
}
