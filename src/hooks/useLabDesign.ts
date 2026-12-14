import { useEffect, useMemo, useRef, useState } from 'react';
import type { LabDesign } from '../../shared/lab';
import { validateProject } from '../../shared/project-validation';
import { syntaxSourceKey } from '../../shared/syntax-sources';
import type { Diagnostic, Project } from '../../shared/types';
import { request } from '../lib/api';
import { t } from '../lib/i18n';

type Preparation = {
  key: string;
  design?: LabDesign;
  problem?: { error: string; diagnostics: Diagnostic[] };
};

/** A prior success cannot supply ports or drive the bench for another revision. */
export function useLabDesign(project: Project, active: boolean) {
  const [answer, setAnswer] = useState<Preparation>();
  const latest = useRef(project);
  latest.current = project;
  const key = useMemo(
    () => JSON.stringify([project.id ?? project.name, syntaxSourceKey(project)]),
    [project],
  );
  const current = answer?.key === key ? answer : undefined;
  const design = current?.design;
  useEffect(() => {
    if (!active || design) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const validated = validateProject(latest.current);
        const result = await request<{
          design?: LabDesign;
          error?: string;
          diagnostics: Diagnostic[];
        }>('/api/lab', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: validated }),
        });
        if (controller.signal.aborted) return;
        setAnswer(
          result.design
            ? { key, design: result.design }
            : {
                key,
                problem: {
                  error: result.error ?? t('Не удалось подготовить схему.'),
                  diagnostics: result.diagnostics,
                },
              },
        );
      } catch (cause) {
        if (!controller.signal.aborted)
          setAnswer({
            key,
            problem: {
              error: cause instanceof Error ? cause.message : t('Сервис недоступен.'),
              diagnostics: [],
            },
          });
      }
    }, 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, active, design]);
  return { design, problem: current?.problem, loading: active && !current };
}
