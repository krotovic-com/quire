import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { BookTile } from './Library';
import { Icon } from '../components/Icon';
import { useT } from '../lib/i18n';

export function ReadingPage() {
  const t = useT();
  const reading = useQuery({ queryKey: ['books', { status: 'reading', sort: 'recent' }], queryFn: () => api.books({ status: 'reading', sort: 'recent' }) });
  const finished = useQuery({ queryKey: ['books', { status: 'finished', sort: 'recent' }], queryFn: () => api.books({ status: 'finished', sort: 'recent', limit: 24 }) });
  return (
    <>
      <h1 className="display">{t('nav.continueReading')}</h1>
      {reading.data?.items.length === 0 && (
        <div className="empty"><Icon name="reading" size={32} />{t('reading.empty')} <Link to="/">{t('reading.emptyLink')}</Link></div>
      )}
      <div className="grid">{reading.data?.items.map((b) => <BookTile key={b.id} book={b} />)}</div>
      {!!finished.data?.items.length && (
        <>
          <h2 style={{ fontSize: 20 }}>{t('reading.finished')}</h2>
          <div className="grid">{finished.data.items.map((b) => <BookTile key={b.id} book={b} />)}</div>
        </>
      )}
    </>
  );
}
