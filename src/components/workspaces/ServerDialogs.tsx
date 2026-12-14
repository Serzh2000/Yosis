import { Suspense } from 'react';
import type { Project } from '../../../shared/types';
import type { useServerSession } from '../../hooks/useServerSession';
import type { OpenProject } from '../../hooks/useProjectSwitch';
import { identifyProject } from '../../lib/projects';
import { ServerLoginDialog } from '../ServerLoginDialog';
import { ServerSyncDialog } from './lazy-panels';
import { t } from '../../lib/i18n';

type Session = ReturnType<typeof useServerSession>;

interface ServerSyncProps {
  server: Pick<Session, 'session' | 'logout'>;
  project: Project;
  busy: boolean;
  onCourseRestore: () => void;
  openProject: OpenProject;
}

export function ServerSyncSurface({
  server,
  project,
  busy,
  onCourseRestore,
  openProject,
  onClose,
  embedded = false,
  onBusyChange,
}: ServerSyncProps & {
  onClose: () => void;
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  if (!server.session) return null;
  const { session, logout } = server;
  return (
    <Suspense fallback={<p role="status">{t('Загрузка…')}</p>}>
      <ServerSyncDialog
        embedded={embedded}
        project={project}
        user={session.guest ? t('Гость этого браузера') : session.user}
        canLogout={!session.local && !session.guest && !busy}
        onClose={onClose}
        onLogout={logout}
        onCourseRestore={onCourseRestore}
        onOpenCopy={async (load) => {
          await openProject(async () => identifyProject(await load(), true));
        }}
        onBusyChange={onBusyChange}
      />
    </Suspense>
  );
}

/** Вход на сервер и окно синхронизации проектов и прогресса курса. */
export function ServerDialogs({
  loginOpen,
  syncOpen,
  server,
  project,
  busy,
  onCloseLogin,
  onCloseSync,
  onLoggedIn,
  onCourseRestore,
  openProject,
}: ServerSyncProps & {
  loginOpen: boolean;
  syncOpen: boolean;
  server: Pick<Session, 'session' | 'login' | 'logout'>;
  onCloseLogin: () => void;
  onCloseSync: () => void;
  onLoggedIn: () => Promise<unknown>;
}) {
  const { login } = server;
  return (
    <>
      {loginOpen && (
        <ServerLoginDialog
          onClose={onCloseLogin}
          onLogin={async (token) => {
            await login(token);
            await onLoggedIn();
          }}
        />
      )}
      {syncOpen && (
        <ServerSyncSurface
          server={server}
          project={project}
          busy={busy}
          onClose={onCloseSync}
          onCourseRestore={onCourseRestore}
          openProject={openProject}
        />
      )}
    </>
  );
}
