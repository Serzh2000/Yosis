import { boards } from '../../shared/boards';
import type { PhysicalConfig } from '../../shared/physical';
import type { Project } from '../../shared/types';

export function samePhysicalConfig(a: PhysicalConfig, b: PhysicalConfig): boolean {
  return a.cstFile === b.cstFile && a.frequencyMHz === b.frequencyMHz;
}

export function resolvePhysicalConfig(
  project: Project,
  selection?: PhysicalConfig,
): PhysicalConfig {
  const files = project.files.filter((file) => file.name.endsWith('.cst'));
  return {
    cstFile: files.find((file) => file.name === selection?.cstFile)?.name ?? files[0]?.name ?? '',
    frequencyMHz:
      selection?.frequencyMHz ??
      (project.board === 'saylinx' ? 27 : boards[project.board].clockMHz),
  };
}

/** nextpnr uses exactly one CST. Keep other files out of pin lookup and edits. */
export function withActiveConstraints(project: Project, cstFile?: string): Project {
  const active = cstFile ?? project.files.find((file) => file.name.endsWith('.cst'))?.name;
  const files = project.files.filter((file) => !file.name.endsWith('.cst') || file.name === active);
  return files.length === project.files.length ? project : { ...project, files };
}

/** Merge an edited constraints file back without losing alternatives or changing source order. */
export function mergeConstraints(project: Project, edited: Project): Project {
  const cst = edited.files.find((file) => file.name.endsWith('.cst'));
  if (!cst) return project;
  const existing = project.files.some((file) => file.name === cst.name);
  return {
    ...project,
    files: existing
      ? project.files.map((file) => (file.name === cst.name ? cst : file))
      : [...project.files, cst],
  };
}
