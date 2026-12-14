import { t, translateServerMessage } from './i18n';
import type { Project } from '../../shared/types';
import { validateProjectBackup, type ProjectBackup } from '../../shared/project-backup';
import type { CourseProgress } from './learning-course';
import type { LearningDrafts } from './learning-session';
import { parseCourseProgress } from './learning-course';
import { parseLearningDrafts } from './learning-session';
import { localStore, STORAGE_KEYS } from './storage';
import { request, requestRaw, requestVoid } from './api';
import { flushProjectBench, projectBackup } from './project-bench';

export interface ServerProjectSummary {
  id: string;
  name: string;
  top: string;
  board: string;
  updatedAt: string;
  revision: string;
}
export interface ServerProject {
  project: ProjectBackup;
  revision: string;
  updatedAt: string;
}
export interface CourseBackup {
  version: 1;
  course: CourseProgress;
  drafts: LearningDrafts;
}
export async function serverProjects(): Promise<ServerProjectSummary[]> {
  return request('/api/projects');
}
export async function serverProject(id: string): Promise<ServerProject> {
  const value = await request<ServerProject>(`/api/projects/${id}`);
  return { ...value, project: validateProjectBackup(value.project) };
}
export async function uploadProject(project: Project, revision?: string): Promise<ServerProject> {
  if (!project.id) throw new Error(t('Сначала сохраните проект в браузере.'));
  await flushProjectBench(project.id);
  return request(`/api/projects/${project.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(revision ? { 'If-Match': revision } : {}) },
    body: JSON.stringify({ project: await projectBackup(project) }),
  });
}
export async function removeServerProject(id: string, revision: string): Promise<void> {
  await requestVoid(
    `/api/projects/${id}`,
    { method: 'DELETE', headers: { 'If-Match': revision } },
    t('Не удалось удалить проект на сервере.'),
  );
}
export function currentCourseBackup(): CourseBackup {
  return {
    version: 1,
    course: parseCourseProgress(localStore.getItemStrict(STORAGE_KEYS.learningCourse)),
    drafts: parseLearningDrafts(localStore.getItemStrict(STORAGE_KEYS.learningDrafts)),
  };
}
export function parseCourseBackup(value: unknown): CourseBackup {
  if (!value || typeof value !== 'object' || (value as Partial<CourseBackup>).version !== 1)
    throw new Error(t('Сохранённый прогресс имеет неизвестный формат.'));
  const backup = value as Partial<CourseBackup>;
  return {
    version: 1,
    course: parseCourseProgress(backup.course),
    drafts: parseLearningDrafts(backup.drafts),
  };
}
export async function uploadCourse(): Promise<void> {
  const body = JSON.stringify(currentCourseBackup());
  const response = await requestRaw('/api/progress', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (!response.ok) {
    const result = (await response.json()) as { error?: string };
    throw new Error(
      result.error
        ? translateServerMessage(result.error)
        : t('Не удалось сохранить прогресс на сервере.'),
    );
  }
}
export async function downloadCourse(): Promise<CourseBackup> {
  const value = await request<unknown>('/api/progress');
  if (value === null) throw new Error(t('На сервере пока нет сохранённого прогресса курса.'));
  return parseCourseBackup(value);
}
export function restoreCourse(backup: CourseBackup): void {
  // Если данные недоступны для чтения, не заменяем их и не принимаем отказ за пустой ключ.
  localStore.getItemStrict(STORAGE_KEYS.learningCourse);
  const drafts = localStore.getItemStrict(STORAGE_KEYS.learningDrafts);
  localStore.setItemStrict(STORAGE_KEYS.learningDrafts, JSON.stringify(backup.drafts));
  try {
    localStore.setItemStrict(STORAGE_KEYS.learningCourse, JSON.stringify(backup.course));
  } catch (cause) {
    // Неудачная запись прогресса не меняет его. Откатываем только первую запись.
    if (drafts === null) localStore.removeItem(STORAGE_KEYS.learningDrafts);
    else localStore.setItem(STORAGE_KEYS.learningDrafts, drafts);
    throw cause;
  }
}
