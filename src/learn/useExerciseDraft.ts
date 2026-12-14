import { useCallback, useMemo, useState } from 'react';
import { exerciseDraft, type DraftIssue } from './drafts';

export function useExerciseDraft(kind: 'draft' | 'circuit', pageId: string, owner: string | null) {
  const [revision, setRevision] = useState(0);
  const draft = useMemo(() => exerciseDraft(kind, pageId, owner), [kind, pageId, owner]);
  const [problem, setProblem] = useState<{ draft: typeof draft; issue: DraftIssue | null }>();
  const save = useCallback(
    (text: string) => {
      const status = draft.save(text);
      setProblem({ draft, issue: status === 'saved' ? null : status });
    },
    [draft],
  );
  const onReload = () => {
    if (!draft.discard()) {
      setProblem({ draft, issue: 'unavailable' });
      return;
    }
    setProblem(undefined);
    setRevision((n) => n + 1);
  };
  const issue = problem?.draft === draft ? problem.issue : draft.issue();
  const onRetry = () => {
    const text = draft.open();
    if (text !== null) save(text);
  };
  return { draft, save, revision, notice: { draft, issue, onRetry, onReload } };
}
