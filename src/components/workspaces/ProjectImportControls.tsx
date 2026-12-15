import type { useProjectImport } from '../../hooks/useProjectImport';
import { boards, tangBoardIds } from '../../../shared/boards';
import { Dialog } from '../Dialog';
import { t } from '../../lib/i18n';

/** Скрытые поля выбора файла и папки проекта и окно выбора, если в папке несколько проектов. */
export function ProjectImportControls({
  imports,
}: {
  imports: ReturnType<typeof useProjectImport>;
}) {
  const { folderChoice } = imports;
  return (
    <>
      <input
        ref={imports.importRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => void imports.importProject(event.target.files?.[0])}
      />
      <input
        ref={(element) => {
          imports.folderRef.current = element;
          // React has no typed attribute for choosing a folder.
          element?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        hidden
        onChange={(event) => void imports.importFolder(event.target.files)}
      />
      {folderChoice && 'project' in folderChoice && (
        <Dialog
          title={t('Выберите плату Tang')}
          className="dialog folder-choice"
          onClose={imports.closeFolderChoice}
        >
          <p>
            {folderChoice.project.candidates
              ? t(
                  'Чип {part} используется на нескольких платах. Выберите свою и проверьте назначения в .cst.',
                  { part: boards[folderChoice.project.candidates[0]].device },
                )
              : t(
                  'В проекте «{name}» не указана модель ПЛИС. Проверьте назначения в .cst перед сборкой.',
                  { name: folderChoice.project.name },
                )}
          </p>
          <ul>
            {(folderChoice.project.candidates ?? tangBoardIds).map((id) => (
              <li key={id}>
                <button
                  type="button"
                  className="button subtle"
                  onClick={() => imports.chooseFolderBoard(id)}
                >
                  <span>{boards[id].name}</span>
                  <code>{boards[id].device}</code>
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {folderChoice && 'projects' in folderChoice && (
        <Dialog
          title={t('В папке несколько проектов')}
          className="dialog folder-choice"
          onClose={imports.closeFolderChoice}
        >
          <p>{t('Выберите, какой открыть. Каждый проект — это отдельный файл .gprj.')}</p>
          <ul>
            {folderChoice.projects.map((item) => (
              <li key={item.path}>
                <button
                  type="button"
                  className="button subtle"
                  onClick={() => imports.chooseFolderProject(item.path)}
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
