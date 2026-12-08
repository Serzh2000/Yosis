import type { BuildResult, Project } from '../../shared/types';
import { validIdentifier } from '../../shared/verilog-identifiers';
import { guessTop } from './gowin-import';
import { maskVerilogSource, moduleDeclarations } from './verilog-modules';

interface TopModule {
  name: string;
  file: string;
  line: number;
  recommended?: boolean;
}

// Includes, conditional branches and macro calls can change what Yosys reads as a module.
const preprocessing =
  /\x60(?!(?:begin_keywords|celldefine|default_nettype|end_keywords|endcelldefine|line|resetall|timescale)\b)/;

export function inspectTopModule(project: Pick<Project, 'top' | 'files'>): {
  missing: boolean;
  modules: TopModule[];
} {
  const sources = project.files.filter((file) => /\.(v|sv)$/i.test(file.name));
  const modules = new Map<string, TopModule>();
  let uncertain = false;
  for (const file of sources) {
    const masked = maskVerilogSource(file.content);
    uncertain ||= preprocessing.test(masked);
    const newline = /\r\n?|\n/g;
    let nextLine = newline.exec(file.content);
    let line = 1;
    for (const { name, start } of moduleDeclarations(masked)) {
      while (nextLine && nextLine.index < start) {
        line++;
        nextLine = newline.exec(file.content);
      }
      if (validIdentifier(name) && !modules.has(name))
        modules.set(name, { name, file: file.name, line });
    }
  }
  const schematic = project.files.some((file) => /\.ysch$/i.test(file.name));
  const missing = !schematic && (!project.top.trim() || (!uncertain && !modules.has(project.top)));
  const recommended =
    missing && !uncertain
      ? guessTop(
          sources.map((file) => file.content),
          { uniqueRoot: true },
        )
      : undefined;
  if (recommended) {
    const candidate = modules.get(recommended);
    if (candidate) candidate.recommended = true;
  }
  return { missing, modules: [...modules.values()] };
}

const notFound =
  /^(?:top module|module)\s+['"\x60]?\\?([A-Za-z_][\w$]*)['"\x60]?\s+(?:was )?not found(?: in (?:the )?design| after preparation)?[!.]?$/i;
const notPrepared = /^Модуль ([A-Za-z_][\w$]*) не найден после подготовки\.$/;

/** Yosys names the selected top differently from a missing module instantiated by it. */
export function isMissingTopBuild(result: BuildResult): boolean {
  if (result.status !== 'error') return false;
  const matches = (line: string) => {
    const message = line.trim().replace(/^error:\s*/i, '');
    return (notFound.exec(message)?.[1] ?? notPrepared.exec(message)?.[1]) === result.top;
  };
  return (
    (result.error?.split(/\r?\n/).some(matches) ?? false) ||
    result.diagnostics.some((item) => item.severity === 'error' && matches(item.message)) ||
    result.logs.split(/\r?\n/).some((line) => /^\s*error:/i.test(line) && matches(line))
  );
}
