import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProgressSync } from './account/sync';
import type { BookDef } from './content/schema';
import { loadProgress, markDone, markSkipped, recordQuiz } from './progress';
import type { BookProgress, StorageGetter } from './progress';

/**
 * What the learner has done in the open book: kept in localStorage and, with an account, sent
 * to the server after a pause. A copy that arrives from the server (sign-in, another device) is
 * shown without a reload.
 */
export function useLearnProgress(
  book: BookDef,
  owner: string | null,
  storage: StorageGetter,
  sync: ProgressSync,
) {
  const read = useCallback(() => loadProgress(book.id, storage), [book.id, storage]);
  const [state, setState] = useState(() => ({ bookId: book.id, progress: read() }));
  const progress = state.bookId === book.id ? state.progress : read();
  if (state.bookId !== book.id) setState({ bookId: book.id, progress });
  const current = useRef({ bookId: book.id, progress });
  current.current = { bookId: book.id, progress };

  const update = useCallback(
    (change: (progress: BookProgress) => BookProgress) => {
      const active = current.current.bookId === book.id;
      const before = active ? current.current.progress : read();
      const next = change(before);
      if (next === before) return;
      sync.recordChange(owner, book.id, before, next);
      if (active) {
        current.current = { bookId: book.id, progress: next };
        setState(current.current);
      }
    },
    [book.id, owner, read, sync],
  );
  useEffect(
    () =>
      sync.onApplied((changed) => {
        if (changed.includes(book.id)) {
          const next = read();
          current.current = { bookId: book.id, progress: next };
          setState({ bookId: book.id, progress: next });
        }
      }),
    [book.id, read, sync],
  );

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
