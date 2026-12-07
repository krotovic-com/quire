import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LANGUAGES } from '@quire/shared';
import { api } from '../lib/api';
import { Icon } from '../components/Icon';
import { useToast } from '../components/ui';
import { displayLanguage, useI18n } from '../lib/i18n';

interface Props {
  word: string;
  sentence: string | null;
  language: string;
  bookId: string;
  translateInto: string;
  anchor: DOMRect | null;
  mobile: boolean;
  onClose(): void;
  /** Highlight the sentence around the word. */
  onHighlight?: () => void;
}

export function Lookup({ word, sentence, language, bookId, translateInto, anchor, mobile, onClose, onHighlight }: Props) {
  const { t, lang, errorText } = useI18n();
  const toast = useToast();
  const q = useQuery({ queryKey: ['lookup', language, word, sentence], queryFn: () => api.lookup(word, sentence, language), staleTime: Infinity, retry: false });
  const [tab, setTab] = useState<'dictionary' | 'translation' | null>(null);
  useEffect(() => setTab(null), [word]);
  const active = tab ?? q.data?.defaultTab ?? 'dictionary';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async () => {
    await api.saveWord({ bookId, word: q.data?.word ?? word, language, sentence, translation: q.data?.translation?.text ?? null });
    toast(t('lookup.saved', { word }));
  };

  const tabStyle = (on: boolean) => ({ flex: 1, height: 36, border: 0, borderRadius: 8, fontSize: 13, background: on ? '#FFFFFF' : 'transparent', color: on ? '#15161A' : '#3B3F4A', fontWeight: on ? 600 : 400, boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none' });
  const target = LANGUAGES[translateInto]?.native ?? translateInto;

  const width = 360;
  const pos: React.CSSProperties = mobile || !anchor
    ? { position: 'fixed', left: 0, right: 0, bottom: 0, borderRadius: '20px 20px 0 0', paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))', maxHeight: '60vh' }
    : {
        position: 'fixed', width,
        left: Math.max(12, Math.min(window.innerWidth - width - 12, anchor.left + anchor.width / 2 - width / 2)),
        ...(anchor.bottom + 340 < window.innerHeight ? { top: anchor.bottom + 10 } : { bottom: window.innerHeight - anchor.top + 10 }),
        borderRadius: 16, maxHeight: 420,
      };

  return (
    <>
      {mobile && <div style={{ position: 'fixed', inset: 0, zIndex: 59 }} onClick={onClose} aria-hidden="true" />}
      <div role="dialog" aria-label={t('lookup.title', { word })} style={{ ...pos, zIndex: 60, background: '#FFFFFF', color: '#15161A', boxShadow: '0 24px 64px rgba(0,0,0,.35)', padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, fontFamily: 'var(--font-ui)' }}>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="grow">
            <div style={{ fontFamily: 'var(--font-read)', fontSize: 22, fontWeight: 600 }}>{q.data?.word ?? word}</div>
            <div className="xs muted">{q.data?.dictionary?.pronunciation ? `${q.data.dictionary.pronunciation} · ` : ''}{displayLanguage(language, lang)}{q.data?.dictionary?.senses[0] ? ` · ${q.data.dictionary.senses[0].partOfSpeech.toLowerCase()}` : ''}</div>
          </div>
          <button className="icon-btn sm" style={{ background: 'var(--paper)', border: 0 }} aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={14} /></button>
        </div>
        {language !== translateInto && (
          <div className="row" style={{ background: '#F0EFEB', borderRadius: 10, padding: 3, gap: 3 }} role="tablist">
            <button role="tab" aria-selected={active === 'dictionary'} style={tabStyle(active === 'dictionary')} onClick={() => setTab('dictionary')}>{t('lookup.dictionary')}</button>
            <button role="tab" aria-selected={active === 'translation'} style={tabStyle(active === 'translation')} onClick={() => setTab('translation')}>{t('lookup.translateTo', { language: target })}</button>
          </div>
        )}
        {q.isLoading && <div className="small muted">{t('book.lookingUp')}</div>}
        {q.error && <div className="error">{errorText(q.error)}</div>}
        {q.data && active === 'dictionary' && (
          q.data.dictionary ? (
            <div className="stack" style={{ gap: 8 }}>
              {q.data.dictionary.senses.slice(0, 3).map((s, i) => (
                <div key={i} className="stack" style={{ gap: 4 }}>
                  {i > 0 && <div className="xs muted" style={{ textTransform: 'lowercase' }}>{s.partOfSpeech}</div>}
                  {s.definitions.slice(0, 4).map((d, j) => (
                    <div key={j} className="small" style={{ lineHeight: 1.45 }}>
                      <span className="muted">{j + 1}. </span>{d.text}
                      {d.examples[0] && <div className="xs muted" style={{ fontStyle: 'italic', marginTop: 2 }}>“{d.examples[0]}”</div>}
                    </div>
                  ))}
                </div>
              ))}
              <div className="xs muted">{q.data.dictionary.source}</div>
            </div>
          ) : <div className="small muted">{t('lookup.noEntry')}{language !== translateInto ? ` ${t('lookup.tryTranslate')}` : ''}</div>
        )}
        {q.data && active === 'translation' && (
          q.data.translation ? (
            <div className="stack" style={{ gap: 8 }}>
              <div style={{ fontSize: 17, fontWeight: 600 }}>{q.data.translation.text}</div>
              {q.data.translation.inContext && (
                <div className="small"><span className="muted">{t('lookup.inSentence')} </span>„{q.data.translation.inContext}“</div>
              )}
              <div className="xs muted">{q.data.translation.source}</div>
            </div>
          ) : <div className="small muted">{t('lookup.noTranslation')}</div>
        )}
        <div className="row wrap" style={{ gap: 6 }}>
          {onHighlight && <button className="btn sm" onClick={onHighlight}><Icon name="highlight" size={14} /> {t('lookup.highlight')}</button>}
          <button className="btn sm" onClick={() => void save()}><Icon name="bookmark" size={14} /> {t('lookup.saveWord')}</button>
          <button className="btn sm" onClick={() => void navigator.clipboard?.writeText(word).then(() => toast(t('common.copied')))}>{t('common.copy')}</button>
        </div>
      </div>
    </>
  );
}
