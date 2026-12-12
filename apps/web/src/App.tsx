import { lazy, Suspense, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useMe } from './lib/hooks';
import { onProgressSynced, setProgressUser, startProgressSync } from './lib/progress';
import { Shell } from './components/Shell';
import { LoginPage } from './pages/Login';
import { LibraryPage } from './pages/Library';
import { UploadPage } from './pages/Upload';
import { BookPage } from './pages/BookDetail';
import { SettingsPage } from './pages/Settings';
import { ReadingPage } from './pages/Reading';
import { InvitePage } from './pages/Invite';
import { WordsPage } from './pages/Words';
import { CleanupPage } from './pages/Cleanup';

const ReaderPage = lazy(() => import('./reader/ReaderPage'));

export function App() {
  const me = useMe();
  const loc = useLocation();
  const qc = useQueryClient();
  const userId = me.data?.id ?? null;
  // Reading progress is saved on this device first and synced in the background.
  useEffect(() => {
    setProgressUser(userId);
    if (!userId) return;
    const stop = startProgressSync();
    const off = onProgressSynced((ids) => {
      void qc.invalidateQueries({ queryKey: ['books'] });
      for (const id of ids) void qc.invalidateQueries({ queryKey: ['book', id] });
    });
    return () => { stop(); off(); };
  }, [userId, qc]);
  if (me.isLoading) return null;
  if (!me.data) {
    return (
      <Routes>
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />} />
      </Routes>
    );
  }
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/read/:id" element={<ReaderPage />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route element={<Shell />}>
          <Route index element={<LibraryPage />} />
          <Route path="/library/:libraryId" element={<LibraryPage />} />
          <Route path="/library/:libraryId/cleanup" element={<CleanupPage />} />
          <Route path="/reading" element={<ReadingPage />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/book/:id" element={<BookPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/words" element={<WordsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
