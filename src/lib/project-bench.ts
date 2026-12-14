import {
  LAB_LAYOUT_VERSION,
  validateProjectBackup,
  type LabLayout,
  type ProjectBackup,
} from '../../shared/project-backup';
import type { Project } from '../../shared/types';
import { t } from '../../shared/i18n';
import {
  BenchConflictError,
  BenchProjectMissingError,
  loadProjectBench,
  saveProjectBench,
} from './projects';

export type BenchSaveState = 'loading' | 'saved' | 'saving' | 'conflict' | 'error';

/**
 * A browser tab's pending board edits. The database checks every write against the revision
 * originally loaded, or the successful revision returned by the previous write in this tab.
 */
export class BenchSession {
  private revision: string | null | undefined;
  private pending?: Promise<void>;
  private draft?: LabLayout;

  constructor(
    readonly id: string,
    private ensureProject: () => Promise<unknown>,
    private report: (state: BenchSaveState) => void,
  ) {}

  connect(ensureProject: () => Promise<unknown>, report: (state: BenchSaveState) => void): void {
    this.ensureProject = ensureProject;
    this.report = report;
  }

  async load(): Promise<LabLayout | null> {
    await this.pending?.catch(() => {});
    const saved = await loadProjectBench(this.id);
    this.revision = saved?.revision ?? null;
    this.draft = undefined;
    return saved?.layout ?? null;
  }

  draftLayout(): LabLayout | undefined {
    return this.draft;
  }

  edit(layout: LabLayout): void {
    // Live component inputs update their option objects in place.
    this.draft = structuredClone({ ...layout, version: LAB_LAYOUT_VERSION });
    void this.flush().catch(() => {});
  }

  flush(): Promise<void> {
    if (this.pending) return this.pending;
    if (!this.draft) return Promise.resolve();
    this.report('saving');
    this.pending = this.write().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async write(): Promise<void> {
    try {
      if (this.revision === undefined) {
        if (await loadProjectBench(this.id)) throw new BenchConflictError();
        this.revision = null;
      }
      while (this.draft) {
        const layout = this.draft;
        let saved;
        try {
          saved = await saveProjectBench(this.id, layout, this.revision);
        } catch (cause) {
          if (!(cause instanceof BenchProjectMissingError) || this.revision !== null) throw cause;
          // The source autosave may still be pending on a new project's first bench edit.
          await this.ensureProject();
          saved = await saveProjectBench(this.id, layout, this.revision);
        }
        this.revision = saved.revision;
        if (this.draft === layout) this.draft = undefined;
      }
      this.report('saved');
    } catch (cause) {
      const conflict = cause instanceof BenchConflictError;
      this.report(conflict ? 'conflict' : 'error');
      throw conflict ? cause : new Error(t('Не удалось сохранить стол лаборатории.'));
    }
  }
}

const sessions = new Map<string, BenchSession>();

export function registerProjectBench(session: BenchSession): () => void {
  sessions.set(session.id, session);
  return () => {
    if (sessions.get(session.id) !== session) return;
    // Keep a failed or pending draft available to commands after the panel unmounts.
    if (!session.draftLayout()) sessions.delete(session.id);
  };
}

export function getProjectBenchSession(id: string): BenchSession | undefined {
  return sessions.get(id);
}

export function flushProjectBench(id?: string): Promise<void> {
  return (id && sessions.get(id)?.flush()) || Promise.resolve();
}

/** Capture the tab's draft when recovering from a failed local save. */
export async function projectBackup(project: Project): Promise<ProjectBackup> {
  const id = project.id;
  const labBench = id
    ? (sessions.get(id)?.draftLayout() ?? (await loadProjectBench(id))?.layout)
    : (project as ProjectBackup).labBench;
  return validateProjectBackup({ ...project, labBench });
}
