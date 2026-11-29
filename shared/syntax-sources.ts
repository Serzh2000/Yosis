import type { Project } from './types';

export function syntaxSourceKey(project: Project): string {
  const files = project.files
    .filter((file) => !/\.(cst|qsf|sdc)$/i.test(file.name))
    .map((file) => [file.name, file.content])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify([project.board, project.top, files]);
}
