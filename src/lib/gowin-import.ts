import type { Project } from '../../shared/types';
import { boards, tangBoardIds, type TangBoardId } from '../../shared/boards';
import { t } from '../../shared/i18n';
import { maskVerilogSource, moduleDeclarations } from './verilog-modules';

/** One file of a folder the pupil picked: its path inside the folder and its text. */
export interface FolderFile {
  path: string;
  /** The folder picker skipped reading a file that exceeds the import limit. */
  text: string | null;
}

/** What a project needs from a folder; everything else (bitstreams, reports) is left behind. */
export const IMPORTED_FILE = /\.(v|sv|vh|svh|cst|sdc|hex|mem|gprj|json)$/i;
export const MAX_IMPORTED_FILE_BYTES = 512 * 1024;
const SOURCE = /\.(v|sv|vh|svh|cst|sdc|hex|mem)$/i;
const MAX_FILES = 40;

const withoutComments = (text: string) => text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');

function fileText(file: FolderFile): string {
  if (file.text === null)
    throw new Error(
      t('Файл {name} превышает {limit} КБ.', {
        name: file.path,
        limit: MAX_IMPORTED_FILE_BYTES / 1024,
      }),
    );
  return file.text;
}

/**
 * The top module of a set of sources: a module nothing else instantiates. A library file may
 * leave several such modules; the one with the largest design under it is the top.
 */
export function guessTop(
  sources: string[],
  { uniqueRoot = false }: { uniqueRoot?: boolean } = {},
): string | undefined {
  const text = sources.map(maskVerilogSource).join('\n');
  const bodies = new Map<string, string>();
  const endmodule = /(?<![\w$\\])endmodule(?![\w$])/g;
  for (const { name, start } of moduleDeclarations(text)) {
    endmodule.lastIndex = start + name.length;
    const end = endmodule.exec(text);
    if (end) bodies.set(name, text.slice(start + name.length, end.index));
  }
  const names = [...bodies.keys()];
  if (!names.length) return undefined;
  const instance =
    /(?<![\w$\\])\\?([A-Za-z_][\w$]*)(?![\w$])(?=\s*(?:#\s*\(|[A-Za-z_][\w$]*\s*[([]))/g;
  const children = new Map(
    names.map((name) => [
      name,
      [...bodies.get(name)!.matchAll(instance)]
        .map((match) => match[1])
        .filter((other) => other !== name && bodies.has(other)),
    ]),
  );
  const used = new Set([...children.values()].flat());
  const roots = names.filter((name) => !used.has(name));
  if (uniqueRoot) return roots.length === 1 ? roots[0] : undefined;
  const size = (name: string, seen = new Set<string>()): number => {
    if (seen.has(name)) return 0;
    seen.add(name);
    return 1 + children.get(name)!.reduce((sum, child) => sum + size(child, seen), 0);
  };
  return (roots.length ? roots : names).sort((a, b) => size(b) - size(a))[0];
}

/** Gowin EDA saves the full package and speed grade in the Device element's pn attribute. */
function boardsFromDevice(xml: string): Pick<FolderProject, 'board' | 'candidates'> {
  const device = /<Device\b[^>]*>/i.exec(xml.replace(/<!--[\s\S]*?-->/g, ''))?.[0];
  const part = device
    ?.match(/\spn\s*=\s*["']([^"']+)["']/i)?.[1]
    .trim()
    .toUpperCase();
  if (!part) return {};
  const candidates = tangBoardIds.filter((id) => boards[id].device === part);
  if (!candidates.length)
    throw new Error(t('Для ПЛИС {part} нет поддерживаемой платы Tang.', { part }));
  return candidates.length === 1 ? { board: candidates[0] } : { candidates };
}

export type FolderProject = Omit<Project, 'board'> & {
  board?: TangBoardId;
  candidates?: TangBoardId[];
};

/**
 * Turns a folder with a project of the vendor's IDE (Gowin EDA, a `.gprj` file) into a Logra
 * project. The `.gprj` names the sources; memory images next to them come along too. A folder
 * without a `.gprj` is taken as it is: every Verilog and constraint file in it.
 */
export function readFolderProject(files: FolderFile[], which?: string): FolderProject {
  const normal = files.map((file) => ({ ...file, path: file.path.replace(/\\/g, '/') }));
  const gprj = which
    ? normal.find((file) => file.path === which)
    : normal
        .filter((file) => file.path.toLowerCase().endsWith('.gprj'))
        .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
  const base = gprj ? gprj.path.slice(0, gprj.path.lastIndexOf('/') + 1) : '';
  const inside = normal.filter((file) => file.path.startsWith(base) && SOURCE.test(file.path));
  let chosen = inside;
  if (gprj) {
    const listed = new Set(
      [...fileText(gprj).matchAll(/path="([^"]+)"/g)].map(
        (match) => base + match[1].replace(/\\/g, '/'),
      ),
    );
    chosen = inside.filter(
      (file) =>
        listed.has(file.path) ||
        // $readmemh loads these by name; the project file does not list them.
        (/\.(hex|mem)$/i.test(file.path) && !file.path.slice(base.length).startsWith('impl/')),
    );
  }
  if (!chosen.some((file) => /\.(v|sv)$/i.test(file.path)))
    throw new Error(t('В папке не нашлось файлов Verilog (.v или .sv).'));
  // Paths stay as they are in the folder (src/…): the pupil sees the same tree as on disk.
  const prefix = base;
  const named = chosen.map((file) => ({
    name: file.path
      .slice(prefix.length)
      .split('/')
      .map((part) => part.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^[^A-Za-z0-9_]+/, '_'))
      .join('/'),
    content: fileText(file).replace(/^\uFEFF/, ''),
  }));
  if (named.length > MAX_FILES)
    throw new Error(
      t(
        'В проекте {named} файлов, а Logra принимает не больше {MAX_FILES}. Уберите из папки лишнее.',
        { named: named.length, MAX_FILES },
      ),
    );
  const config = normal.find((file) => file.path === `${base}impl/project_process_config.json`);
  let top: string | undefined;
  try {
    top = (JSON.parse(config?.text ?? '{}') as { TopModule?: string }).TopModule || undefined;
  } catch {
    /* A damaged settings file: the top module is found from the sources. */
  }
  const sources = named.filter((file) => /\.(v|sv)$/i.test(file.name)).map((file) => file.content);
  const declared = new Set(
    [
      ...sources
        .map(withoutComments)
        .join('\n')
        .matchAll(/^\s*module\s+([A-Za-z_]\w*)/gm),
    ].map((match) => match[1]),
  );
  if (!top || !declared.has(top)) top = guessTop(sources);
  if (!top) throw new Error(t('В исходниках не найден ни один модуль Verilog.'));
  const folder = (gprj?.path ?? normal[0]?.path ?? 'project').split('/');
  const name = (gprj ? folder[folder.length - 1].replace(/\.gprj$/i, '') : folder[0]) || 'project';
  // The file with the top module opens first, then the other sources, then the rest.
  const rank = (file: { name: string; content: string }) =>
    !/\.(v|sv)$/i.test(file.name)
      ? 2
      : new RegExp(`\\bmodule\\s+${top}\\b`).test(withoutComments(file.content))
        ? 0
        : 1;
  named.sort((a, b) => rank(a) - rank(b));
  return {
    name: name.slice(0, 100),
    top,
    ...(gprj && boardsFromDevice(fileText(gprj))),
    files: named,
  };
}

/** Raw HDL defaults to Nano 20K. A shared device ID requires an explicit carrier selection. */
export function projectFromFolder(files: FolderFile[], which?: string): Project {
  const { candidates, ...project } = readFolderProject(files, which);
  if (candidates) throw new Error(t('Выберите базовую плату для этой ПЛИС.'));
  return { ...project, board: project.board ?? 'tangnano20k' };
}

/** Every vendor project in a picked folder: the pupil may have chosen a folder of several. */
export function gowinProjects(files: FolderFile[]): { path: string; title: string }[] {
  return files
    .map((file) => file.path.replace(/\\/g, '/'))
    .filter((path) => path.toLowerCase().endsWith('.gprj'))
    .sort()
    .map((path) => ({
      path,
      // The folder of the project tells more than the name of its file.
      title: path.split('/').slice(1, -1).join(' / ') || path.split('/').pop()!,
    }));
}
