import type { Preset, PresetSettings, ReaderTheme } from '@quire/shared';
import { READER_FONTS, THEME_COLORS, fontStack } from '@quire/shared';
import { useT } from '../lib/i18n';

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
  const t = useT();
  const active = presets.find((p) => p.id === activeId);
  const step = (k: 'fontSize' | 'lineHeight' | 'measure', d: number, min: number, max: number) =>
    onChange({ [k]: Math.round(Math.min(max, Math.max(min, draft[k] + d)) * 100) / 100 } as Partial<PresetSettings>);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="xs muted">{t('format.saved')}</div>
      <div className="field">{t('format.yourPresets')}
        <div className="row wrap chips-scroll" style={{ gap: 8 }}>
          {presets.map((p) => <button key={p.id} className="chip pick" aria-pressed={p.id === activeId} onClick={() => onPick(p)}>{p.name}</button>)}
        </div>
      </div>
      <div className="field">{t('format.theme')}
        <div className="row" style={{ gap: 8 }}>
          {(Object.keys(THEME_COLORS) as ReaderTheme[]).map((k) => (
            <button key={k} aria-pressed={draft.theme === k} onClick={() => onChange({ theme: k })}
              style={{ flex: 1, height: 44, borderRadius: 10, background: THEME_COLORS[k].page, color: THEME_COLORS[k].ink, border: draft.theme === k ? '2px solid #4338CA' : '1px solid #E3E2DD', fontSize: 14 }}>
              {t(`theme.${k}`)}
            </button>
          ))}
        </div>
      </div>
      {comic ? (
        <div className="field">{t('format.fit')}
          <div className="row" style={{ gap: 8 }}>
            <button className="chip pick" aria-pressed={draft.comicFit === 'width'} onClick={() => onChange({ comicFit: 'width' })}>{t('format.fitWidth')}</button>
            <button className="chip pick" aria-pressed={draft.comicFit === 'page'} onClick={() => onChange({ comicFit: 'page' })}>{t('format.fitPage')}</button>
          </div>
        </div>
      ) : (
        <>
          <label className="field">{t('format.typeface')}
            <select className="input" value={draft.font} onChange={(e) => onChange({ font: e.target.value })} style={{ fontFamily: fontStack(draft.font) }}>
              {READER_FONTS.map((f) => <option key={f} value={f}>{f === 'System' ? t('format.systemFont') : f}</option>)}
            </select>
          </label>
          <div style={row}><span className="small">{t('format.textSize')}</span>
            <div className="row"><button className="icon-btn sm" aria-label={t('format.smaller')} onClick={() => step('fontSize', -1, 12, 36)}>A−</button><span style={{ width: 28, textAlign: 'center' }}>{draft.fontSize}</span><button className="icon-btn sm" aria-label={t('format.larger')} onClick={() => step('fontSize', 1, 12, 36)}>A+</button></div>
          </div>
          <div style={row}><span className="small">{t('format.lineSpacing')}</span>
            <div className="row"><button className="icon-btn sm" aria-label={t('format.tighter')} onClick={() => step('lineHeight', -0.05, 1.1, 2.2)}>−</button><span style={{ width: 36, textAlign: 'center' }}>{draft.lineHeight.toFixed(2)}</span><button className="icon-btn sm" aria-label={t('format.looser')} onClick={() => step('lineHeight', 0.05, 1.1, 2.2)}>+</button></div>
          </div>
          <div style={row}><span className="small">{t('format.lineWidth')}</span>
            <div className="row"><button className="icon-btn sm" aria-label={t('format.narrower')} onClick={() => step('measure', -40, 400, 1100)}>−</button><span style={{ width: 52, textAlign: 'center' }}>{draft.measure}px</span><button className="icon-btn sm" aria-label={t('format.wider')} onClick={() => step('measure', 40, 400, 1100)}>+</button></div>
          </div>
          <div style={row}><span className="small">{t('format.justify')}</span>
            <button className="toggle" role="switch" aria-checked={draft.align === 'justify'} aria-label={t('format.justify')} onClick={() => onChange({ align: draft.align === 'justify' ? 'left' : 'justify' })} />
          </div>
          <div style={row}><span className="small">{t('format.override')}</span>
            <button className="toggle" role="switch" aria-checked={draft.overridePublisher} aria-label={t('format.override')} onClick={() => onChange({ overridePublisher: !draft.overridePublisher })} />
          </div>
        </>
      )}
      {active && <button className="btn primary" disabled={!dirty || busy} onClick={onUpdate}>{t('format.update', { name: active.name })}</button>}
      <div className="row">
        <button className="btn grow" disabled={busy} onClick={onSaveNew}>{t('format.saveNew')}</button>
        <button className="btn grow" disabled={busy} onClick={onUseForBook}>{t('format.useForBook')}</button>
      </div>
      <div className="xs muted">{t('format.note')}</div>
    </div>
  );
}
