import { useEffect, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  ChevronRight,
  FolderOpen,
  GraduationCap,
  LayoutTemplate,
  Moon,
  Plus,
  Sun,
} from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { LEARN_ROOT } from '../learn/routes';
import { rememberStudioPlace } from '../learn/studio-return';
import { language, switchLanguage, t, withUrlLanguage } from '../lib/i18n';
import { getResumeProject, type ProjectSummary } from '../lib/projects';
import { studioUrl } from '../lib/studio-route';
import type { ProjectHubView } from './ProjectHub';
import { preloadEditor } from './workspaces/lazy-panels';
import './studio-start.css';

export type StudioLaunchView = 'workspace' | ProjectHubView;

export function StudioStartScreen({
  onLaunch,
}: {
  onLaunch: (view: StudioLaunchView, projectId?: string) => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const [recent, setRecent] = useState<ProjectSummary>();
  useEffect(() => {
    let active = true;
    void getResumeProject()
      .then((project) => {
        if (active) setRecent(project);
      })
      .catch(() => {
        // The textbook is still usable if the browser cannot open project storage.
      });
    return () => {
      active = false;
    };
  }, []);
  // Студия открывается на вкладке кода: пока пользователь выбирает проект, редактор уже загружен.
  useEffect(() => {
    const load = () => {
      void preloadEditor().catch(() => {});
    };
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(load, 1500);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(load, { timeout: 5000 });
    return () => window.cancelIdleCallback(idle);
  }, []);

  function resume(event: MouseEvent<HTMLAnchorElement>) {
    if (
      !recent ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    onLaunch('workspace', recent.id);
  }

  return (
    <div className="studio-start">
      <header className="studio-start-header">
        <span className="studio-start-brand">
          <span className="sh-brand-mark" aria-hidden="true" />
          <strong>logra</strong>
        </span>
        <div className="studio-start-tools">
          <button
            type="button"
            className="icon-button"
            title={t('Язык интерфейса')}
            aria-label={t('Язык интерфейса')}
            onClick={() => switchLanguage(language() === 'en' ? 'ru' : 'en')}
          >
            {language() === 'en' ? 'RU' : 'EN'}
          </button>
          <button
            type="button"
            className="icon-button"
            title={theme === 'dark' ? t('Светлая тема') : t('Тёмная тема')}
            aria-label={theme === 'dark' ? t('Светлая тема') : t('Тёмная тема')}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button
            type="button"
            className="button subtle studio-start-open"
            aria-label={t('Открыть студию')}
            onClick={() => onLaunch('workspace')}
          >
            <span>{t('Открыть студию')}</span>
            <span className="studio-start-open-short">{t('В студию')}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="studio-start-main" aria-labelledby="studio-start-title">
        <div className="studio-start-intro">
          <h1 id="studio-start-title">{t('С чего начнём?')}</h1>
          <p>{t('Учебник и студия для работы с ПЛИС.')}</p>
        </div>
        <div className="studio-start-grid">
          <a
            className="studio-start-course"
            href={withUrlLanguage(LEARN_ROOT)}
            onClick={() => rememberStudioPlace('')}
            aria-labelledby="studio-start-course"
            aria-describedby="studio-start-course-detail"
          >
            <GraduationCap className="studio-start-course-icon" size={32} aria-hidden="true" />
            <h2 id="studio-start-course">{t('Учебник Logra')}</h2>
            <p id="studio-start-course-detail">
              {t('Логические схемы, Verilog и практика на виртуальной плате.')}
            </p>
            <span className="studio-start-course-cta">
              {t('Открыть учебник')}
              <ArrowRight size={17} aria-hidden="true" />
            </span>
          </a>

          <section className="studio-start-projects" aria-label={t('Проекты')}>
            <button
              type="button"
              aria-label={t('Создать проект')}
              onClick={() => onLaunch('create')}
            >
              <Plus aria-hidden="true" />
              <span>
                <strong>{t('Создать проект')}</strong>
                <small>{t('Напишите код или соберите логическую схему.')}</small>
              </span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t('Готовые примеры')}
              onClick={() => onLaunch('examples')}
            >
              <LayoutTemplate aria-hidden="true" />
              <span>
                <strong>{t('Готовые примеры')}</strong>
                <small>{t('Откройте рабочую схему с кодом и назначенными выводами.')}</small>
              </span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
            <button type="button" aria-label={t('Мои проекты')} onClick={() => onLaunch('library')}>
              <FolderOpen aria-hidden="true" />
              <span>
                <strong>{t('Мои проекты')}</strong>
                <small>{t('Сохранённые проекты и импорт файлов.')}</small>
              </span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </section>
        </div>

        {recent && (
          <a
            className="studio-start-recent"
            href={studioUrl(location.href, 'code', recent.id)}
            onClick={resume}
            aria-labelledby="studio-start-resume"
            aria-describedby="studio-start-recent-name"
          >
            <FolderOpen size={19} aria-hidden="true" />
            <span>
              <strong id="studio-start-resume">{t('Продолжить проект')}</strong>
              <small id="studio-start-recent-name">{recent.name}</small>
            </span>
            <ArrowRight size={17} aria-hidden="true" />
          </a>
        )}
      </main>
    </div>
  );
}
