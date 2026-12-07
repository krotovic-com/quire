import type { Book } from '@quire/shared';
import { coverUrl } from '../lib/api';
import { useT } from '../lib/i18n';

const PALETTE: [string, string][] = [
  ['#1E3A5F', '#F3EBDD'], ['#F3EBDD', '#7A1E2C'], ['#F2A93B', '#15161A'], ['#15161A', '#C7D2FE'], ['#0F766E', '#F4F4F2'],
  ['#7A1E2C', '#F3EBDD'], ['#C7D2FE', '#1E1B4B'], ['#E3E2DD', '#15161A'], ['#B4232C', '#FFF7E6'], ['#3F3B2F', '#F2A93B'],
];
const colorsFor = (id: string) => PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length]!;

/** Real cover when there is one, otherwise a typographic cover in brand colours. */
export function Cover({ book, thumb = true, badge = true }: { book: Book; thumb?: boolean; badge?: boolean }) {
  const t = useT();
  const [bg, fg] = colorsFor(book.id);
  return (
    <div className="cover" style={{ background: book.hasCover ? undefined : bg, color: fg }}>
      {book.hasCover ? (
        <img src={coverUrl(book, thumb)} alt="" loading="lazy" />
      ) : (
        <div className="fallback">
          <div className="t">{book.metadata.title ?? book.fileName}</div>
          <div className="a">{book.metadata.authors?.join(', ')}</div>
        </div>
      )}
      {badge && book.kind === 'comic' && <span className="badge">{t('book.comicBadge')}</span>}
    </div>
  );
}
