import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProgressSync } from './account/sync';
import { books } from './content/books';
import type { BookDef } from './content/schema';
import { learnerStorageKey, markDone, markSkipped, progressKey, recordQuiz } from './progress';
import type { BookProgress } from './progress';

/**
 * What the learner has done in the open book: kept in localStorage and, with an account, sent
 * to the server after a pause. A copy that arrives from the server (sign-in, another device) is
 * shown without a reload.
 */
export function useLearnProgress(book: BookDef, owner: string | null, sync: ProgressSync) {
  const read = useCallback(() => sync.loadBookProgress(owner, book.id), [sync, owner, book.id]);
  const [state, setState] = useState(() => ({ owner, bookId: book.id, progress: read() }));
  const sameBook = state.owner === owner && state.bookId === book.id;
  const progress = sameBook ? state.progress : read();
  if (!sameBook) setState({ owner, bookId: book.id, progress });
  const current = useRef({ owner, bookId: book.id, progress });
  current.current = { owner, bookId: book.id, progress };

  const update = useCallback(
    (change: (progress: BookProgress) => BookProgress) => {
      const active = current.current.owner === owner && current.current.bookId === book.id;
      const before = active ? current.current.progress : read();
      const next = change(before);
      if (next === before) return;
      sync.recordChange(owner, book.id, before, next);
      if (active) {
        current.current = { owner, bookId: book.id, progress: next };
        setState(current.current);
      }
    },
    [book.id, owner, read, sync],
  );
  useEffect(() => {
    const refresh = () => {
      current.current = { owner, bookId: book.id, progress: read() };
      setState(current.current);
    };
    const unsubscribe = sync.onApplied((_, appliedOwner) => {
      if (appliedOwner === owner) refresh();
    });
    const keys = books.map((item) => learnerStorageKey(owner, progressKey(item.id)));
    const onStorage = (event: StorageEvent) => {
      const changed = event.key;
      if (!changed || keys.some((key) => changed === key || changed.startsWith(key + '.pending.')))
        refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
    };
  }, [book.id, owner, read, sync]);

  return {
    progress,
    markDone: useCallback((pageId: string) => update((p) => markDone(p, pageId)), [update]),
    markSkipped: useCallback((pageId: string) => update((p) => markSkipped(p, pageId)), [update]),
    answer: useCallback(
      (pageId: string, choice: number) => update((p) => recordQuiz(p, pageId, choice)),
      [update],
    ),
  };
}
export type LearnProgress = ReturnType<typeof useLearnProgress>;
