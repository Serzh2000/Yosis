import { useCallback, useRef, useState } from 'react';
import { t } from '../../shared/i18n';
import type { RefObject } from 'react';
import type * as monaco from 'monaco-editor/editor/editor.api.js';
import type { Project } from '../../shared/types';
import type { WorkTab } from '../lib/studio-tabs';
import { workTabForFile } from '../lib/file-templates';
import type { SourceLocation } from '../lib/netlist';

export type HighlightedSource = { file: string; line: number };

/**
 * Имя файла проекта, которому соответствует путь из журнала или схемы. Пути могут быть полными
 * (`/work/rtl/alu.v`) или с обратными слэшами; файлы вне проекта (`/share/…`) не открываются.
 */
export function resolveSourceName(
  files: readonly { name: string }[],
  file: string,
): string | undefined {
  const normalized = file.replaceAll('\\', '/');
  if (normalized.startsWith('/share/')) return undefined;
  let best: string | undefined;
  for (const { name } of files) {
    if (name === normalized) return name;
    if ((!best || name.length > best.length) && normalized.endsWith('/' + name)) best = name;
  }
  return best;
}
export function canNavigateTo(files: readonly { name: string }[], file: string): boolean {
  return resolveSourceName(files, file) !== undefined;
}

export function matchesSource(
  source: SourceLocation[],
  highlighted?: HighlightedSource | null,
  files?: readonly { name: string }[],
): boolean {
  if (!highlighted) return false;
  return source.some(
    (item) =>
      !item.viaRegister &&
      highlighted.line >= item.line &&
      highlighted.line <= (item.endLine ?? item.line) &&
      resolveSourceName(files ?? [{ name: highlighted.file }], item.file) === highlighted.file,
  );
}

function reveal(editor: monaco.editor.IStandaloneCodeEditor, line: number) {
  editor.setPosition({ lineNumber: line, column: 1 });
  editor.revealLineInCenter(line);
  editor.focus();
}

/**
 * Переход «элемент схемы или строка журнала -> строка кода»: открывает вкладку и файл, подсвечивает
 * строку и прокручивает редактор. Если редактор ещё не смонтирован, строка запоминается и
 * показывается при монтировании.
 */
export function useSourceNavigation({
  projectRef,
  setWorkTab,
  setActiveFile,
  onError,
}: {
  projectRef: RefObject<Project>;
  setWorkTab: (tab: WorkTab) => void;
  setActiveFile: (name: string) => void;
  onError: (message: string) => void;
}) {
  const mounted = useRef<{
    file: string;
    editor: monaco.editor.IStandaloneCodeEditor;
    model: monaco.editor.ITextModel;
  } | null>(null);
  const pendingNavigation = useRef<HighlightedSource | null>(null);
  const [highlightedSource, setHighlightedSource] = useState<HighlightedSource>();

  const canNavigateSource = useCallback(
    (file: string) => canNavigateTo(projectRef.current.files, file),
    [projectRef],
  );

  const navigateSource = useCallback(
    (file: string, line: number) => {
      const sourceName = resolveSourceName(projectRef.current.files, file);
      if (!sourceName) {
        onError(t('Исходник {file} отсутствует в текущем проекте.', { file }));
        return;
      }
      setWorkTab(workTabForFile(sourceName, projectRef.current.board));
      setActiveFile(sourceName);
      setHighlightedSource({ file: sourceName, line });
      const current = mounted.current;
      if (
        current?.file === sourceName &&
        current.editor.getDomNode()?.isConnected &&
        current.editor.getModel() === current.model
      ) {
        pendingNavigation.current = null;
        reveal(current.editor, line);
      } else {
        pendingNavigation.current = { file: sourceName, line };
      }
    },
    [projectRef, setWorkTab, setActiveFile, onError],
  );

  /** Редактор файла смонтирован: показать отложенную строку, если она относится к этому файлу. */
  const mountEditor = useCallback(
    (sourceName: string, editor: monaco.editor.IStandaloneCodeEditor) => {
      const model = editor.getModel();
      if (!model) return;
      mounted.current = { file: sourceName, editor, model };
      const pending = pendingNavigation.current;
      pendingNavigation.current = null;
      if (pending?.file === sourceName) reveal(editor, pending.line);
    },
    [],
  );
  const selectLine = useCallback((file: string, line: number) => {
    pendingNavigation.current = null;
    setHighlightedSource({ file, line });
  }, []);
  const clearHighlight = useCallback(() => {
    pendingNavigation.current = null;
    setHighlightedSource(undefined);
  }, []);

  return {
    highlightedSource,
    canNavigateSource,
    navigateSource,
    mountEditor,
    selectLine,
    clearHighlight,
  };
}
