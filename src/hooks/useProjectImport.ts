import { useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { OpenProject, ProjectSelection } from './useProjectSwitch';
import { MAX_PROJECT_JSON_BYTES } from '../../shared/project-limits';
import {
  IMPORTED_FILE,
  MAX_IMPORTED_FILE_BYTES,
  gowinProjects,
  projectFromFolder,
  type FolderFile,
} from '../lib/gowin-import';
import { identifyProject, validateProject, validateProjectBackup } from '../lib/projects';
import { t } from '../../shared/i18n';

export type FolderChoice = {
  files: FolderFile[];
  projects: { path: string; title: string }[];
};

const MAX_IMPORTED_FILES = 400;

/**
 * Импорт проекта из файла JSON и из папки проекта Gowin. Выбор проекта нумеруется: если за время
 * чтения файлов ученик открыл другой проект, устаревший импорт молча отбрасывается.
 */
export function useProjectImport({
  openProject,
  beginSelection,
  busyRef,
  onError,
}: {
  openProject: OpenProject;
  beginSelection: () => ProjectSelection;
  busyRef: RefObject<boolean>;
  onError: (message: string) => void;
}) {
  const importRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const [folderChoice, setFolderChoice] = useState<FolderChoice | null>(null);
  const importProject = async (file: File | undefined) => {
    if (!file || busyRef.current) return;
    const isCurrent = beginSelection();
    setFolderChoice(null);
    if (importRef.current) importRef.current.value = '';
    try {
      if (file.size > MAX_PROJECT_JSON_BYTES)
        throw new Error(
          t('Файл проекта превышает {limit} МБ.', { limit: MAX_PROJECT_JSON_BYTES / 1024 / 1024 }),
        );
      const text = await file.text();
      if (!isCurrent()) return;
      const next = validateProjectBackup(JSON.parse(text));
      await openProject(identifyProject(next, true), { isCurrent });
    } catch (cause) {
      if (isCurrent())
        onError(cause instanceof Error ? cause.message : t('Не удалось открыть проект.'));
    }
  };

  /** A folder with a project of the vendor's IDE (or just Verilog files) picked by the pupil. */
  const importFolder = async (list: FileList | null) => {
    if (!list?.length || busyRef.current) return;
    const isCurrent = beginSelection();
    setFolderChoice(null);
    const selected = [...list];
    if (folderRef.current) folderRef.current.value = '';
    try {
      const wanted = selected.filter((file) => IMPORTED_FILE.test(file.name));
      if (wanted.length > MAX_IMPORTED_FILES)
        throw new Error(t('В папке слишком много файлов. Выберите папку одного проекта.'));
      const files = await Promise.all(
        wanted.map(async (file) => ({
          path: file.webkitRelativePath || file.name,
          text: file.size <= MAX_IMPORTED_FILE_BYTES ? await file.text() : null,
        })),
      );
      if (!isCurrent()) return;
      const found = gowinProjects(files);
      // A folder of several projects: the pupil says which one.
      if (found.length > 1) setFolderChoice({ files, projects: found });
      else
        await openProject(identifyProject(validateProject(projectFromFolder(files)), true), {
          isCurrent,
        });
    } catch (cause) {
      if (isCurrent())
        onError(cause instanceof Error ? cause.message : t('Не удалось открыть папку проекта.'));
    }
  };

  /** Ученик выбрал один из нескольких проектов папки. */
  const chooseFolderProject = async (path: string) => {
    if (!folderChoice || busyRef.current) return;
    const isCurrent = beginSelection();
    const { files } = folderChoice;
    setFolderChoice(null);
    try {
      await openProject(identifyProject(validateProject(projectFromFolder(files, path)), true), {
        isCurrent,
      });
    } catch (cause) {
      if (isCurrent())
        onError(cause instanceof Error ? cause.message : t('Не удалось открыть проект.'));
    }
  };

  return {
    importRef,
    folderRef,
    folderChoice,
    closeFolderChoice: () => setFolderChoice(null),
    importProject,
    importFolder,
    chooseFolderProject,
    pickProjectFile: () => importRef.current?.click(),
    pickProjectFolder: () => folderRef.current?.click(),
  };
}
