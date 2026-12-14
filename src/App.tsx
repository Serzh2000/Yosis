import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { Project } from '../shared/types';
import './components/studio-header.css';
import { BuildLogs } from './components/BuildLogs';
import { StudioGuide } from './components/StudioGuide';
import { StudioHeader } from './components/StudioHeader';
import { StudioNavigation } from './components/StudioNavigation';
import { StudioStartScreen, type StudioLaunchView } from './components/StudioStartScreen';
import { TopModuleDialog } from './components/TopModuleDialog';
import { FileNameDialog } from './components/workspaces/FileNameDialog';
import { MissionHost } from './components/workspaces/MissionHost';
import { PersistentPanels } from './components/workspaces/PersistentPanels';
import { ProjectFilesPane } from './components/workspaces/ProjectFilesPane';
import { ProjectHubHost } from './components/workspaces/ProjectHubHost';
import { ProjectImportControls } from './components/workspaces/ProjectImportControls';
import type { EditorBindings } from './components/workspaces/ProjectSourceEditor';
import { ServerDialogs, ServerSyncSurface } from './components/workspaces/ServerDialogs';
import { SourceWorkspaces } from './components/workspaces/SourceWorkspaces';
import { StudioNotices } from './components/workspaces/StudioNotices';
import { StudioStatusBar } from './components/workspaces/StudioStatusBar';
import { useBuild } from './hooks/useBuild';
import { useRailNarrow } from './hooks/useRailNarrow';
import { useHardwareState } from './hooks/useHardwareState';
import { useHealth } from './hooks/useHealth';
import { useNetlistSelection, useNetlistView } from './hooks/useNetlistView';
import { useProjectFiles } from './hooks/useProjectFiles';
import { useProjectImport } from './hooks/useProjectImport';
import { useProjectStore } from './hooks/useProjectStore';
import { useProjectSwitch, type OpenProject } from './hooks/useProjectSwitch';
import { useServerSession } from './hooks/useServerSession';
import { useSourceNavigation } from './hooks/useSourceNavigation';
import { useStaleExample } from './hooks/useStaleExample';
import { useStudioRoute } from './hooks/useStudioRoute';
import { useStudioShortcuts } from './hooks/useStudioShortcuts';
import { useTheme } from './hooks/useTheme';
import { rememberStudioPlace } from './learn/studio-return';
import type { LearningGuide, LearningWorkspace } from './lib/learning-types';
import { loadExample, loadProject } from './lib/projects';
import { flushProjectBench, type BenchSaveState } from './lib/project-bench';
import { inspectTopModule, isMissingTopBuild } from './lib/project-top';
import { linkVcdSignal } from './lib/signal-link';
import { readStudioRoute, workTabs } from './lib/studio-route';
import { physicalStatus, synthesisStatus } from './lib/studio-status';
import type { VcdSignal } from './lib/vcd';
import { language, switchLanguage, t } from './lib/i18n';

type MissionPreview = { id: string; vcd: string; snapshot: string; name: string };
type StudioRoute = ReturnType<typeof readStudioRoute>;

export default function App() {
  const [launch, setLaunch] = useState<{ route: StudioRoute; view: StudioLaunchView } | null>(
    () => {
      const initialUrl = new URL(location.href);
      const route = readStudioRoute(initialUrl.href);
      const tab = initialUrl.searchParams.get('tab');
      return route.projectId || route.lessonId || workTabs.some((item) => item === tab)
        ? { route, view: 'workspace' }
        : null;
    },
  );
  if (launch) return <Studio initialRoute={launch.route} initialView={launch.view} />;
  return (
    <StudioStartScreen
      onLaunch={(view, projectId) => setLaunch({ route: { tab: 'code', projectId }, view })}
    />
  );
}

/** Композиция студии: состояние живёт в хуках, разметка вкладок — в components/workspaces. */
function Studio({
  initialRoute,
  initialView,
}: {
  initialRoute: StudioRoute;
  initialView: StudioLaunchView;
}) {
  const store = useProjectStore(initialRoute.projectId);
  const { project, setProject, projectRef, projectSnapshot, savedProjects } = store;
  const { ready, saveState, storageError, flushSave: flushSourceSave } = store;
  const [benchSave, setBenchSave] = useState<{ id: string; state: BenchSaveState }>();
  const onBenchSaveState = useCallback(
    (id: string, state: BenchSaveState) => setBenchSave({ id, state }),
    [],
  );
  const flushSave = useCallback(
    async (value = projectRef.current) => {
      const saved = await flushSourceSave(value);
      await flushProjectBench(value.id);
      return saved;
    },
    [flushSourceSave, projectRef],
  );
  const server = useServerSession();
  const { health, healthError, healthLoading, checkHealth } = useHealth();
  const hardware = useHardwareState(project);
  const [loginOpen, setLoginOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [learningSession, setLearningSession] = useState(0);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [learningGuide, setLearningGuide] = useState<LearningGuide | null>(null);
  const [missionOpen, setMissionOpen] = useState(false);
  const [missionPreview, setMissionPreview] = useState<MissionPreview | null>(null);
  const [projectHubView, setProjectHubView] = useState(
    initialView === 'workspace' ? null : initialView,
  );
  const [projectHubStart, setProjectHubStart] = useState<string | undefined>();
  const [plannerSignal, setPlannerSignal] = useState('');
  const [logsOpen, setLogsOpen] = useState(false);
  const [logTab, setLogTab] = useState<'logs' | 'diagnostics'>('logs');
  const [showGuide, setShowGuide] = useState(false);
  const [topDialog, setTopDialog] = useState<'choose' | 'synthesize' | null>(null);

  // Маршрут вызывает переключатель проекта, объявленный ниже.
  const openProjectRef = useRef<OpenProject>(async () => false);
  const openProjectForwarded = useCallback<OpenProject>(
    (next, options) => openProjectRef.current(next, options),
    [],
  );
  const rail = useRailNarrow();
  const { workTab, setWorkTab, lessonId, setLessonId, visited } = useStudioRoute({
    initialRoute,
    ready,
    projectId: project.id,
    board: project.board,
    projectRef,
    openProject: openProjectForwarded,
    onError: setError,
  });
  const files = useProjectFiles({
    project,
    cstFile: hardware.config.cstFile,
    onSelectCst: (cstFile) => hardware.onConfigChange({ ...hardware.config, cstFile }),
    setProject,
    ready,
    workTab,
    setWorkTab,
    onError: setError,
    closeProjectHub: () => setProjectHubView(null),
  });
  const { theme, toggleTheme } = useTheme();
  const sourceNav = useSourceNavigation({
    projectRef,
    setWorkTab,
    setActiveFile: files.selectFile,
    onError: setError,
  });
  const selection = useNetlistSelection(project.top, workTab);
  const { setSelectedModule, setSelectedCell, setHighlightedSignal } = selection;
  const { build, buildSnapshot, submitting, pollError, busy, elapsed, ...buildActions } = useBuild({
    projectRef,
    ready,
    onError: setError,
    onStart: () => {
      setHighlightedSignal(null);
      setError('');
      setSelectedCell(null);
      setLogTab('logs');
    },
    onResult: (result) => {
      setSelectedModule(result.top);
      if (result.status === 'success') setSelectedCell(null);
      if (result.status === 'error') {
        setLogTab('diagnostics');
        setLogsOpen(true);
      }
    },
  });
  const { startBuild, cancelBuild, resetBuild } = buildActions;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const stale = !!build && !!buildSnapshot && projectSnapshot !== buildSnapshot;
  const topAnalysis = useMemo(
    () => inspectTopModule({ top: project.top, files: project.files }),
    [project.top, project.files],
  );
  const missingTop = topAnalysis.missing || (!!build && !stale && isMissingTopBuild(build));
  const synthesize = useCallback(async () => {
    if (busyRef.current || topDialog) return;
    if (missingTop) {
      setTopDialog('synthesize');
      return;
    }
    await startBuild();
  }, [missingTop, startBuild, topDialog]);
  const existingNames = useMemo(
    () => [project.name, ...savedProjects.map((item) => item.name)],
    [project.name, savedProjects],
  );
  const { staleExample, dismissStaleExample } = useStaleExample(project, ready);
  const netlistView = useNetlistView({
    build,
    project,
    workTab,
    selectedModule: selection.selectedModule,
    selectedCell: selection.selectedCell,
  });
  useStudioShortcuts({
    startBuild: synthesize,
    flushSave,
    onEscape: () => {
      files.closeFileDialog();
      setShowGuide(false);
    },
  });
  useEffect(() => {
    if (server.loginRequired) setLoginOpen(true);
  }, [server.loginRequired]);
  useEffect(() => {
    if (!projectHubView) setProjectHubStart(undefined);
  }, [projectHubView]);

  const { setActiveFile, clearDeletedFile } = files;
  const { clearHighlight } = sourceNav;
  const resetSelectionFor = useCallback(
    (opened: Project) => {
      setActiveFile(opened.files[0].name);
      setSelectedModule(opened.top);
      setSelectedCell(null);
      clearHighlight();
      setHighlightedSignal(null);
      setProjectHubView(null);
      clearDeletedFile();
      setWorkTab(opened.files[0].name.endsWith('.ysch') ? 'design' : 'code');
      setPlannerSignal('');
      setTopDialog(null);
      setError('');
    },
    [
      setActiveFile,
      setSelectedModule,
      setSelectedCell,
      clearHighlight,
      setHighlightedSignal,
      clearDeletedFile,
      setWorkTab,
    ],
  );
  const { openProject, beginSelection, projectSession } = useProjectSwitch({
    busyRef,
    projectRef,
    flushSave,
    saveCopy: store.saveCopy,
    resetBuild,
    selectProject: store.selectProject,
    onOpened: resetSelectionFor,
  });
  openProjectRef.current = openProject;
  const imports = useProjectImport({ openProject, beginSelection, busyRef, onError: setError });
  const openFromWorkspace = (next: Parameters<OpenProject>[0]) =>
    void openProject(next).catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : t('Не удалось открыть проект.')),
    );

  const exploreLearningWorkspace = (workspace: LearningWorkspace, guide: LearningGuide) => {
    setLearningGuide(guide);
    setWorkTab(
      workspace === 'pins' ? 'constraints' : workspace === 'board' ? 'virtual' : workspace,
    );
  };
  const revealSignal = (signal: VcdSignal) => {
    const link = !stale && build?.rtl && linkVcdSignal(build.rtl, project.top, signal);
    if (!link) return;
    setHighlightedSignal(link);
    setSelectedModule(link.module);
    setSelectedCell(null);
    clearHighlight();
    setWorkTab('rtl');
    setInfo(
      t('Сигнал {name}: подсвечены связи и элементы модуля {module}.', {
        name: link.name,
        module: link.module,
      }),
    );
  };
  const openServer = () => (server.session ? setSyncOpen(true) : setLoginOpen(true));
  const navigating = useRef(false);
  async function leaveStudio(navigate: () => void) {
    if (navigating.current) return;
    navigating.current = true;
    try {
      // A second edit can arrive while IndexedDB is committing the first one.
      let source: Project;
      do {
        source = projectRef.current;
        await flushSave();
      } while (source !== projectRef.current);
      navigate();
    } catch (cause) {
      setProjectHubView(null);
      setError(
        cause instanceof Error ? cause.message : t('Не удалось сохранить проект в браузере.'),
      );
    } finally {
      navigating.current = false;
    }
  }
  function openLearn(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    const target = event.currentTarget.href;
    void leaveStudio(() => {
      rememberStudioPlace(location.search);
      location.assign(target);
    });
  }
  const chooseTop = (name: string) => {
    const current = projectRef.current;
    if (
      busyRef.current ||
      current.top === name ||
      !topAnalysis.modules.some((module) => module.name === name)
    )
      return;
    const next = { ...current, top: name };
    setProject(next);
    setSelectedModule(name);
    setSelectedCell(null);
    setHighlightedSignal(null);
    setPlannerSignal('');
    setError('');
    setTopDialog(null);
    if (topDialog === 'synthesize') void startBuild(next);
  };
  const serverLabel = server.session ? t('Синхронизация') : t('Войти');
  function restoreCourse() {
    setLearningSession((value) => value + 1);
    setWorkTab('code');
  }
  const editor: EditorBindings = {
    project,
    setProject,
    syntaxAvailable: !!health?.capabilities.synthesis,
    synthesisBusy: busy,
    theme,
    saveState,
    diagnostics: stale ? [] : (build?.diagnostics ?? []),
    onSelectLine: sourceNav.selectLine,
    onMount: sourceNav.mountEditor,
  };
  const showBuildLog = ['code', 'design', 'rtl', 'technology', 'constraints'].includes(workTab);

  if (!ready)
    return (
      <div className="empty-workspace" role="status">
        <LoaderCircle className="spin" size={24} />
        {t('Открываем проекты…')}
      </div>
    );
  return (
    <div className={`studio ${rail.narrow ? 'rail-narrow' : ''}`} data-theme={theme}>
      {missionOpen && (
        <MissionHost
          project={project}
          projectSnapshot={projectSnapshot}
          workTab={workTab}
          busy={busy}
          health={health}
          build={build}
          buildSnapshot={buildSnapshot}
          stale={stale}
          selectedCell={selection.selectedCell}
          hardware={hardware}
          existingNames={existingNames}
          savedProjects={savedProjects}
          onPreview={setMissionPreview}
          onClose={() => setMissionOpen(false)}
          onNavigate={setWorkTab}
          onLoad={openFromWorkspace}
          onRestore={(id) => openFromWorkspace(() => loadProject(id))}
          onError={setError}
        />
      )}
      <StudioHeader
        project={project}
        busy={busy}
        submitting={submitting}
        theme={theme}
        showSynthesis={showBuildLog}
        synthesisAvailable={!!health?.capabilities.synthesis}
        healthLoading={healthLoading}
        serverLabel={serverLabel}
        showServer={!server.session?.local}
        onServer={openServer}
        onCode={() => setWorkTab('code')}
        onProjectHub={() => {
          void flushSave().catch(() => {});
          setProjectHubView('create');
        }}
        onCancel={() => void cancelBuild()}
        onSynthesize={synthesize}
        onToggleTheme={toggleTheme}
        onSwitchLanguage={() =>
          void leaveStudio(() => switchLanguage(language() === 'en' ? 'ru' : 'en'))
        }
        onGuide={() => setShowGuide(true)}
      />
      <ProjectImportControls imports={imports} />
      <StudioNavigation
        tab={workTab}
        board={project.board}
        onChange={setWorkTab}
        onLearn={openLearn}
        narrow={rail.narrow}
        onToggleNarrow={rail.toggle}
        fileManagerOpen={files.fileManagerOpen}
        filesAvailable={files.usesProjectFiles}
        onToggleFiles={() => files.setFileManagerOpen(!files.fileManagerOpen)}
        constraintsCount={files.constraintsFiles.length}
        schematicAvailable={
          workTab === 'design' || project.files.some((file) => file.name.endsWith('.ysch'))
        }
        synthesisStatus={synthesisStatus(build, busy, stale)}
        physicalStatus={physicalStatus(hardware.physical, projectSnapshot)}
      />

      <StudioNotices
        workTab={workTab}
        error={error}
        healthError={healthError}
        pollError={pollError}
        saveFailed={saveState === 'error'}
        storageError={storageError}
        onCloseError={() => setError('')}
        onReconnect={() => void checkHealth()}
        missingTop={missingTop ? project.top : undefined}
        onChooseTop={() => setTopDialog('choose')}
        info={info}
        onCloseInfo={() => setInfo('')}
        staleExample={staleExample}
        onOpenFreshExample={() => {
          if (staleExample) openFromWorkspace(loadExample(staleExample.example, existingNames));
        }}
        onDismissStaleExample={dismissStaleExample}
        deletedFile={files.deletedFile}
        onRestoreFile={files.restoreDeletedFile}
        onCloseDeletedFile={files.clearDeletedFile}
        learningGuide={learningGuide}
        onBackToLesson={() => setWorkTab('code')}
        onHideGuide={() => setLearningGuide(null)}
      />
      <div
        className={`project-shell ${files.usesProjectFiles && files.fileManagerOpen ? 'files-open' : ''}`}
      >
        {files.usesProjectFiles && (
          <ProjectFilesPane project={project} setProject={setProject} files={files} />
        )}
        <main className="main-workspace">
          <SourceWorkspaces
            workTab={workTab}
            project={project}
            setProject={setProject}
            build={build}
            buildSnapshot={buildSnapshot}
            stale={stale}
            busy={busy}
            health={health}
            files={files}
            editor={editor}
            model={netlistView}
            selection={{
              selectedCell: selection.selectedCell,
              highlightedSignal: selection.highlightedSignal,
              highlightedSource: sourceNav.highlightedSource,
              onSelectCell: setSelectedCell,
              onSelectModule: (name) => {
                setSelectedModule(name);
                setSelectedCell(null);
              },
            }}
            links={sourceNav}
            plannerSignal={plannerSignal}
            setWorkTab={setWorkTab}
            onPins={(signal) => {
              setPlannerSignal(signal);
              setWorkTab('constraints');
            }}
            onNewFromElements={() => {
              setProjectHubStart('schematic');
              setProjectHubView('create');
            }}
            onSynthesize={synthesize}
          />
          <PersistentPanels
            labSave={{ ensureProjectSaved: flushSourceSave, onBenchSaveState }}
            visited={visited}
            workTab={workTab}
            project={project}
            setProject={setProject}
            projectSession={projectSession}
            build={build}
            stale={stale}
            busy={busy}
            health={health}
            guidedPreview={missionPreview}
            learning={{
              session: learningSession,
              lessonId,
              onLessonChange: setLessonId,
              onLoadProject: openFromWorkspace,
              onExplore: exploreLearningWorkspace,
              onStartMission: () => setMissionOpen(true),
            }}
            hardware={hardware}
            setWorkTab={setWorkTab}
            onSynthesize={synthesize}
            onRevealSignal={revealSignal}
          />
          {showBuildLog && (
            <BuildLogs
              build={build}
              busy={busy}
              elapsed={elapsed}
              logsOpen={logsOpen}
              setLogsOpen={setLogsOpen}
              logTab={logTab}
              setLogTab={setLogTab}
              navigateSource={sourceNav.navigateSource}
            />
          )}
        </main>
      </div>
      <button id="build-shortcut" hidden onClick={synthesize} />
      <StudioStatusBar
        health={health}
        healthLoading={healthLoading}
        busy={busy}
        build={build}
        saveState={saveState}
        benchSaveState={benchSave?.id === project.id ? benchSave?.state : undefined}
        top={project.top}
        board={project.board}
      />

      <ServerDialogs
        loginOpen={loginOpen}
        syncOpen={syncOpen}
        server={server}
        project={project}
        busy={busy}
        onCloseLogin={() => setLoginOpen(false)}
        onCloseSync={() => setSyncOpen(false)}
        onLoggedIn={checkHealth}
        onCourseRestore={restoreCourse}
        openProject={openProject}
      />
      {projectHubView && (
        <ProjectHubHost
          store={{ ...store, flushSave }}
          busyRef={busyRef}
          build={build}
          buildFresh={!stale}
          initialStart={projectHubStart}
          initialView={projectHubView}
          openProject={openProject}
          renderSync={(onBusyChange) =>
            server.session ? (
              <ServerSyncSurface
                embedded
                server={server}
                project={project}
                busy={busy}
                onClose={() => setProjectHubView(null)}
                onBusyChange={onBusyChange}
                onCourseRestore={() => {
                  restoreCourse();
                  setProjectHubView(null);
                }}
                openProject={openProject}
              />
            ) : (
              <section className="project-hub-connect">
                <h3 className="project-hub-title">{t('Синхронизация')}</h3>
                <p>
                  {t('Войдите в мастерскую, чтобы сохранять проекты и прогресс курса на сервере.')}
                </p>
                <button type="button" className="button primary" onClick={openServer}>
                  {t('Подключиться к мастерской')}
                </button>
              </section>
            )
          }
          onClose={() => setProjectHubView(null)}
          onImport={imports.pickProjectFile}
          onImportFolder={imports.pickProjectFolder}
        />
      )}
      {files.fileDialog && (
        <FileNameDialog
          dialog={files.fileDialog}
          error={files.fileError}
          onChange={files.changeFileDialogValue}
          onClose={files.closeFileDialog}
          onSubmit={files.submitFile}
        />
      )}
      {topDialog && (
        <TopModuleDialog
          key={project.id}
          currentTop={project.top}
          modules={topAnalysis.modules.filter((module) => module.name !== project.top)}
          resumeSynthesis={topDialog === 'synthesize'}
          onSelect={chooseTop}
          onOpenSource={() => {
            setTopDialog(null);
            setWorkTab('code');
          }}
          onClose={() => setTopDialog(null)}
        />
      )}
      {showGuide && <StudioGuide onClose={() => setShowGuide(false)} />}
    </div>
  );
}
