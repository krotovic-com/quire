import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { languageName } from '@quire/shared';
import { api } from '../lib/api';
import { Icon } from '../components/Icon';

export function WordsPage() {
  const qc = useQueryClient();
  const words = useQuery({ queryKey: ['words'], queryFn: api.words });
  const del = useMutation({ mutationFn: api.deleteWord, onSuccess: () => qc.invalidateQueries({ queryKey: ['words'] }) });
  return (
    <>
      <h1 className="display">Word list</h1>
      <p className="muted" style={{ margin: 0 }}>Words you saved while reading. Long-press a word in the reader and choose “Save to word list”.</p>
      {words.data?.length === 0 && <div className="empty"><Icon name="list" size={32} />No saved words yet.</div>}
      <div className="card" style={{ padding: '4px 20px', display: words.data?.length ? undefined : 'none' }}>
        {words.data?.map((w) => (
          <div key={w.id} className="queue-row">
            <div className="grow">
              <div><strong>{w.word}</strong> <span className="xs muted">{languageName(w.language)}</span></div>
              {w.translation && <div className="small">{w.translation}</div>}
              {w.sentence && <div className="xs muted" style={{ fontStyle: 'italic' }}>“{w.sentence}”</div>}
            </div>
            <button className="icon-btn sm plain" aria-label={`Delete ${w.word}`} onClick={() => del.mutate(w.id)}><Icon name="trash" size={16} /></button>
          </div>
        ))}
      </div>
    </>
  );
}
