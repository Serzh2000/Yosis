import { t } from '../lib/i18n';
import { Suspense, lazy, useState } from 'react';
import { STORAGE_KEYS } from '../lib/storage';
import { defaultStorage, learnerScope, legacyLearner } from './progress';
import type { Project } from '../../shared/types';
import { partById } from '../lib/lab/catalog';
import type { BenchState, TaskDef } from './content/schema';

const LabPanel = lazy(() =>
  import('../components/lab/LabPanel').then((module) => ({ default: module.LabPanel })),
);

/** The bench of the book is its own: lessons do not touch the learner's projects. */
export const BENCH_PROJECT: Project = {
  id: '00000000-0000-4000-8000-00000000b001',
  name: t('Стол учебника'),
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'top.v',
      content: 'module top (input wire a, output wire y);\n    assign y = a;\nendmodule\n',
    },
  ],
};

export function benchStorageKey(owner: string | null) {
  return STORAGE_KEYS.labLayout(BENCH_PROJECT.id + ':' + learnerScope(owner));
}

export function migrateBench(owner: string | null, storage = defaultStorage) {
  const key = benchStorageKey(owner);
  try {
    const area = storage();
    if (owner && legacyLearner(storage) === owner && area.getItem(key) === null) {
      const legacy = area.getItem(STORAGE_KEYS.labLayout(BENCH_PROJECT.id!));
      if (legacy !== null) area.setItem(key, legacy);
    }
  } catch {
    // Keep the old layout if storage is full or unavailable.
  }
  return key;
}

/** Judges a state of the bench by the checklist of the task, or by its one condition. */
export function judgeBench(task: Extract<TaskDef, { kind: 'build' }>, state: BenchState) {
  const safe = (until: (state: BenchState) => boolean) => {
    try {
      return until(state);
    } catch {
      return false;
    }
  };
  const items = (task.checklist ?? []).map((item) => ({ text: item.text, ok: safe(item.until) }));
  const done = safe(task.until) && items.every((item) => item.ok);
  return { items, done };
}

/** The parts the pages of a book ask for; the library offers just those (and the breadboard). */
export function offeredParts(wanted: string[]) {
  const known = wanted.filter((id) => partById.has(id));
  return known.length ? [...new Set([...known, 'breadboard'])] : undefined;
}

/**
 * The bench of the desk: the laboratory with the board on its breadboard. It keeps running while
 * hidden behind another view, so the layout the learner built is still there when they come back.
 */
export function Bench({
  active,
  owner,
  wanted,
  onBench,
}: {
  active: boolean;
  owner: string | null;
  wanted: string[];
  onBench: (state: BenchState) => void;
}) {
  const [layoutStorageKey] = useState(() => migrateBench(owner));
  return (
    <Suspense fallback={<p className="learn-note desk-note">{t('Готовим стол…')}</p>}>
      <LabPanel
        project={BENCH_PROJECT}
        layoutStorageKey={layoutStorageKey}
        active={active}
        onChange={() => undefined}
        onOpenPins={() => undefined}
        onBench={onBench}
        allowedParts={offeredParts(wanted)}
        sceneOnly
      />
    </Suspense>
  );
}
