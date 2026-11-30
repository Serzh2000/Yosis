import type { Project } from './types';

export function syntaxSourceKey(project: Project): string {
  // Yosys can include any project file and searches folders in project order.
  const files = project.files.map((file) => [file.name, file.content]);
  return JSON.stringify([project.board, project.top, files]);
}
