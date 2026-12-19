import { t, withUrlLanguage } from '../lib/i18n';
import { request } from '../lib/api';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Cpu, Moon, Sun, Trophy, Workflow } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { achievementTitle, diffAchievements, ownedFor } from './achievements';
import { AccountButton } from './account/AccountButton';
import { AccountProvider, useAccount } from './account/AccountProvider';
import { LevelBadge } from './account/Level';
import { Medal } from './account/Medals';
import { useMedalNotices } from './account/medal-watch';
import { Bench, judgeBench } from './BenchTask';
import { books } from './content/books';
import { flattenBook, type BenchState, type BookDef, type PageDef } from './content/schema';
import { bookInHdl } from './content/variant';
import { useHdl } from '../hooks/useHdl';
import { LessonCard, type TaskStatus } from './LessonCard';
import {
  bookProgress,
  learnerScope,
  learnerStorage,
  loadAchievements,
  loadCurrent,
  loadPlace,
  saveAchievements,
  saveCurrent,
  savePlace,
} from './progress';
import { learnRoutePath, learnView, parseLearnRoute } from './routes';
import { SchematicTask } from './SchematicTask';
import { resolveStart } from './start';
import { deskFor, type DeskView } from './stages';
import { studioReturnHref } from './studio-return';
import { exerciseDraft } from './drafts';
import { useLearnProgress } from './useLearnProgress';
import type { RunResult } from './useExerciseRun';
import { VerilogTask } from './VerilogTask';
import './learn.css';
import './account/account.css';

const CabinetPage = lazy(() => import('./account/CabinetPage'));
const MODE_ICON = { verilog: Cpu, schematic: Workflow } as const;
const DESIGN_LABEL = { verilog: t('Код'), schematic: t('Схема') } as const;

/** Entry of the textbook: the lesson screen, or one of the two cabinets that live beside it. */
export default function LearnApp() {
  // Lesson checks and the syntax check run on the server of the studio and need its guest
  // session. The textbook may be the first page a learner opens, so it starts the session itself.
  useEffect(() => {
    void request('/api/session').catch(() => {});
  }, []);
  const view = learnView(location.pathname);
  if (view === 'book')
    return (
      <AccountProvider>
        <AccountLesson />
      </AccountProvider>
    );
  return (
    <Suspense fallback={null}>
      <CabinetPage view={view} />
    </Suspense>
  );
}

function AccountLesson() {
  const { status, user } = useAccount();
  if (status === 'loading') return <p className="learn-note">{t('Открываем учебник…')}</p>;
  const owner = user?.id ?? null;
  return <Lesson key={learnerScope(owner)} owner={owner} />;
}

function Lesson({ owner }: { owner: string | null }) {
  const account = useAccount();
  const storage = useMemo(() => learnerStorage(owner), [owner]);
  const place = useCallback((id: string) => loadPlace(id, storage), [storage]);
  const { theme, toggleTheme } = useTheme();
  const [hdl, setHdl] = useHdl();
  // The same book in the chosen language: the pages keep their ids, so the address works in both.
  const shelfBooks = useMemo(() => books.map((item) => bookInHdl(item, hdl)), [hdl]);
  const [route, setRoute] = useState(() =>
    resolveStart(parseLearnRoute(location.pathname), books, loadCurrent(storage), place),
  );
  const book = shelfBooks.find((item) => item.id === route.bookId)!;
  const pages = useMemo(() => flattenBook(book), [book]);
  // A page of the SystemVerilog-only chapter does not exist in Verilog: return to the place
  // the reader was left at.
  useEffect(() => {
    if (pages.some((item) => item.page.id === route.pageId)) return;
    setRoute(resolveStart({ bookId: route.bookId }, shelfBooks, loadCurrent(storage), place));
  }, [pages, route.pageId, route.bookId, shelfBooks, storage, place]);
  const index = Math.max(
    0,
    pages.findIndex((item) => item.page.id === route.pageId),
  );
  const current = pages[index]!;
  const page = current.page;
  const insertTarget =
    page.task?.kind === 'sim'
      ? page
      : current.lesson?.pages.find((item) => item.task?.kind === 'sim');
  const learner = useLearnProgress(book, owner, account.sync);
  const progress = learner.progress;
  const done = progress.done.includes(page.id);

  // The visit journal: every page the learner reads, answers and checks, for the teacher.
  const track = account.track;
  useEffect(() => {
    track('page_open', { bookId: book.id, pageId: page.id });
  }, [track, book.id, page.id]);

  // Medals and the level of the whole course: a badge in the header and a notice for a new one.
  const medalWatch = useMedalNotices(
    account.sync,
    owner,
    progress,
    account.user?.role === 'student',
  );
  useEffect(() => {
    if (!medalWatch.notice) return;
    const timer = window.setTimeout(medalWatch.dismiss, 4600);
    return () => clearTimeout(timer);
  }, [medalWatch.notice, medalWatch.dismiss]);

  // Achievements are only ever added: a new one is remembered and announced once.
  const [awards, setAwards] = useState<string[]>(() => loadAchievements(storage));
  const [award, setAward] = useState<string | null>(null);
  const queued = useRef<string[]>([]);
  useEffect(() => {
    const diff = diffAchievements(book, progress, awards);
    if (!diff.fresh.length) return;
    saveAchievements(diff.all, storage);
    setAwards(diff.all);
    queued.current = [...queued.current, ...diff.fresh];
    setAward((now) => now ?? queued.current.shift() ?? null);
    // The list is saved, not announced again, when the book is merely reopened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, progress]);
  useEffect(() => {
    if (!award) return;
    const timer = window.setTimeout(() => {
      setAward(queued.current.shift() ?? null);
    }, 4200);
    return () => clearTimeout(timer);
  }, [award]);

  // The address follows the page, and the page is remembered for next time.
  useEffect(() => {
    const path = learnRoutePath(route);
    if (location.pathname !== path) history.replaceState(null, '', withUrlLanguage(path));
    saveCurrent(route, storage);
    savePlace(route.bookId, route.pageId, storage);
    document.title = `${current.lesson?.title ?? book.title} — Logra`;
  }, [route, current, book.title, storage]);
  useEffect(() => {
    const back = () =>
      setRoute(
        resolveStart(parseLearnRoute(location.pathname), books, loadCurrent(storage), place),
      );
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [storage, place]);
  const go = useCallback((bookId: string, pageId: string) => {
    const path = learnRoutePath({ bookId, pageId });
    if (location.pathname === path) return;
    setRoute({ bookId, pageId });
    history.pushState(null, '', withUrlLanguage(path));
  }, []);
  const goPage = useCallback((pageId: string) => go(book.id, pageId), [go, book.id]);

  // The desk shows the board, or the work of the page (the code or the circuit); a page that asks
  // for one of them turns the desk to it, and the learner can turn it back.
  const [view, setView] = useState<DeskView>(() => deskFor(page) ?? 'bench');
  const [benchSeen, setBenchSeen] = useState(view === 'bench');
  const wanted = deskFor(page);
  useEffect(() => {
    // A page without work of its own leaves nothing to show in the editor: back to the board.
    setView((now) => wanted ?? (now === 'design' ? 'bench' : now));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);
  useEffect(() => {
    if (view === 'bench') setBenchSeen(true);
  }, [view]);

  const [contentsOpen, setContentsOpen] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [insert, setInsert] = useState<{ pageId: string; code: string } | null>(null);
  const onInsertApplied = useCallback((applied: NonNullable<typeof insert>) => {
    setInsert((pending) => (pending === applied ? null : pending));
  }, []);
  const [results, setResults] = useState<Record<string, RunResult | null>>({});

  const doneRef = useRef(progress.done);
  doneRef.current = progress.done;
  const taskDone = useCallback(
    (pageId: string) => {
      if (doneRef.current.includes(pageId)) return;
      learner.markDone(pageId);
      track('lesson_done', { bookId: book.id, pageId });
      setSuccess(pageId);
    },
    [learner, track, book.id],
  );
  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(null), 4200);
    return () => window.clearTimeout(timer);
  }, [success]);

  const turn = useCallback(
    (delta: number) => {
      const next = pages[index + delta];
      if (!next) return;
      // Going on past an unfinished task asks first; going back never does.
      if (delta > 0 && page.task && !doneRef.current.includes(page.id)) {
        setConfirmSkip(true);
        return;
      }
      setSuccess(null);
      goPage(next.page.id);
    },
    [pages, index, page, goPage],
  );
  const onSkipAnswer = (goOn: boolean) => {
    setConfirmSkip(false);
    const next = pages[index + 1];
    if (!goOn || !next) return;
    learner.markSkipped(page.id);
    goPage(next.page.id);
  };
  const pickBook = (bookId: string) => {
    if (bookId === book.id) return;
    track('book_open', { bookId });
    const target = resolveStart({ bookId }, books, loadCurrent(storage), place);
    go(target.bookId, target.pageId);
  };
  useEffect(() => setConfirmSkip(false), [page.id]);

  // The bench tells how it stands; a build task is met when its conditions hold.
  const [bench, setBench] = useState<BenchState | null>(null);
  const status = useMemo<TaskStatus>(() => {
    const task = page.task;
    const verdict = task?.kind === 'build' && bench ? judgeBench(task, bench) : null;
    return { items: verdict?.items ?? [], result: results[page.id] ?? null };
  }, [page, bench, results]);
  const buildMet = page.task?.kind === 'build' && bench ? judgeBench(page.task, bench).done : false;
  useEffect(() => {
    if (buildMet) taskDone(page.id);
  }, [buildMet, page.id, taskDone]);

  const onResult = useCallback(
    (result: RunResult | null) => {
      setResults((all) =>
        (all[page.id] ?? null) === result ? all : { ...all, [page.id]: result },
      );
      if (!result) return;
      account.recordAttempt({
        bookId: book.id,
        pageId: page.id,
        total: result.total,
        failed: result.failed,
        detail: result.detail || undefined,
        outcome: result.outcome,
        code: result.code,
      });
      const outcome = result.outcome ?? (result.total > 0 && result.failed === 0 ? 'pass' : 'fail');
      track('check_run', {
        bookId: book.id,
        pageId: page.id,
        detail: result.outcome ? outcome : `${outcome}.${result.failed}`,
      });
      if (result.total > 0 && result.failed === 0) taskDone(page.id);
    },
    [account, book.id, page.id, taskDone, track],
  );
  const onAnswer = (pageId: string, choice: number) => {
    learner.answer(pageId, choice);
    const quiz = pages.find((item) => item.page.id === pageId)?.page;
    const block = quiz?.blocks.find((item) => item.kind === 'quiz');
    const right = block?.kind === 'quiz' && choice === block.answer;
    track(right ? 'quiz_right' : 'quiz_wrong', { bookId: book.id, pageId });
    if (right && quiz?.task?.kind === 'quiz') taskDone(pageId);
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest('input, textarea, select, .monaco-editor, .learn-circuit'))
      )
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape' && confirmSkip) setConfirmSkip(false);
      else if (event.key === 'Home') {
        event.preventDefault();
        setContentsOpen(true);
      } else if (contentsOpen || confirmSkip) return;
      else if (event.key === 'ArrowRight' || event.key === 'PageDown') turn(1);
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') turn(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [turn, contentsOpen, confirmSkip]);

  const shelf = useMemo(
    () =>
      shelfBooks.map((item) => {
        const total = bookProgress(
          item,
          item.id === book.id ? progress : account.sync.loadBookProgress(owner, item.id),
        );
        return {
          id: item.id,
          title: item.title,
          available: item.available,
          done: total.done,
          total: total.total,
        };
      }),
    [account.sync, book.id, owner, progress, shelfBooks],
  );
  const achievements = useMemo(() => ownedFor(book, awards), [book, awards]);

  return (
    <div className="learn-root" data-theme-mode={theme}>
      <header className="learn-top">
        <a
          className="learn-brand"
          href={studioReturnHref()}
          aria-label={t('К студии')}
          title={t('К студии')}
        >
          <ArrowLeft size={17} aria-hidden="true" />
          <strong>Logra</strong>
        </a>
        <BookTitle book={book} />
        {/* The language of listings and tasks; it exists where the book has both. */}
        {book.id === 'verilog' && (
          <div className="learn-views learn-lang" role="group" aria-label={t('Язык описания схем')}>
            <button
              type="button"
              aria-pressed={hdl === 'verilog'}
              onClick={() => setHdl('verilog')}
            >
              Verilog
            </button>
            <button
              type="button"
              aria-pressed={hdl === 'systemverilog'}
              onClick={() => setHdl('systemverilog')}
            >
              SystemVerilog
            </button>
          </div>
        )}
        <div className="learn-views" role="group" aria-label={t('Что на столе')}>
          <button type="button" aria-pressed={view === 'design'} onClick={() => setView('design')}>
            {DESIGN_LABEL[book.mode]}
          </button>
          <button type="button" aria-pressed={view === 'bench'} onClick={() => setView('bench')}>
            {t('Плата')}
          </button>
        </div>
        <div className="learn-top-actions">
          <button
            type="button"
            className="learn-top-button"
            aria-label={theme === 'dark' ? t('Светлая тема') : t('Тёмная тема')}
            title={theme === 'dark' ? t('Светлая тема') : t('Тёмная тема')}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <a
            className="learn-level-link"
            href={withUrlLanguage('/learn/cabinet')}
            hidden={!medalWatch.xp}
          >
            <LevelBadge xp={medalWatch.xp} />
          </a>
          <AccountButton />
        </div>
      </header>
      {/* A narrow screen shares its height by what the page asks for: the desk, or only reading. */}
      <div
        className={'learn-desk' + (folded ? ' card-folded' : '')}
        data-view={view}
        data-work={wanted ?? 'none'}
      >
        <section
          className="desk-view"
          hidden={view !== 'design'}
          aria-label={DESIGN_LABEL[book.mode]}
        >
          <DesignDesk
            book={book}
            page={page}
            done={done}
            insert={insert}
            onInsertApplied={onInsertApplied}
            onResult={onResult}
          />
        </section>
        <section className="desk-view desk-bench" hidden={view !== 'bench'} aria-label={t('Плата')}>
          {benchSeen ? (
            <Bench
              owner={owner}
              active={view === 'bench'}
              wanted={page.blocks.flatMap((block) =>
                block.kind === 'parts' ? block.items.map((part) => part.def) : [],
              )}
              onBench={setBench}
            />
          ) : null}
        </section>
        <LessonCard
          book={book}
          pages={pages}
          index={index}
          contentsOpen={contentsOpen}
          onTurn={turn}
          onGo={goPage}
          onContents={setContentsOpen}
          onFold={setFolded}
          learning={{
            progress,
            status,
            confirmSkip,
            onSkipAnswer,
            books: shelf,
            onPickBook: pickBook,
            hdl,
            onHdl: setHdl,
            track,
            onAnswer,
            achievements,
            onInsert: insertTarget
              ? (code) => {
                  const saved = exerciseDraft('draft', insertTarget.id, owner).open();
                  if (
                    saved !== null &&
                    saved !== code &&
                    !window.confirm(t('Заменить сохранённый черновик этого задания примером?'))
                  )
                    return;
                  setInsert({ pageId: insertTarget.id, code });
                  if (insertTarget.id !== page.id) goPage(insertTarget.id);
                  setView('design');
                }
              : undefined,
          }}
        />
        {success === page.id ? (
          <div className="learn-success" role="status">
            <div className="learn-success-card">
              <span className="learn-success-seal" aria-hidden="true">
                <Check size={30} strokeWidth={3} />
              </span>
              <strong className="learn-success-kicker">{t('Задание выполнено')}</strong>
              <h2>{current.lesson?.title ?? t('Справочник')}</h2>
              <div className="learn-success-row">
                <button type="button" onClick={() => setSuccess(null)}>
                  {t('Остаться')}
                </button>
                {index < pages.length - 1 ? (
                  <button
                    type="button"
                    className="learn-success-next"
                    onClick={() => {
                      setSuccess(null);
                      setConfirmSkip(false);
                      goPage(pages[index + 1]!.page.id);
                    }}
                  >
                    {t('К следующему')}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
        {!award && medalWatch.notice ? (
          <div className="learn-award" role="status">
            {medalWatch.notice.kind === 'medal' ? (
              <>
                <span className="learn-award-medal" aria-hidden="true">
                  <Medal item={medalWatch.notice.medal} size={40} />
                </span>
                <span>
                  <small>{t('Новая медаль')}</small>
                  <strong>{medalWatch.notice.medal.title}</strong>
                </span>
              </>
            ) : (
              <>
                <span className="learn-award-seal" aria-hidden="true">
                  <Trophy size={18} />
                </span>
                <span>
                  <small>{t('Новый уровень {level}', { level: medalWatch.notice.xp.level })}</small>
                  <strong>{medalWatch.notice.xp.title}</strong>
                </span>
              </>
            )}
          </div>
        ) : null}
        {award ? (
          <div className="learn-award" role="status">
            <span className="learn-award-seal" aria-hidden="true">
              <Trophy size={18} />
            </span>
            <span>
              <small>{t('Достижение')}</small>
              <strong>{achievementTitle(book, award)}</strong>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function BookTitle({ book }: { book: BookDef }) {
  const Icon = MODE_ICON[book.mode];
  return (
    <span className="learn-book-title">
      <Icon size={16} aria-hidden="true" /> <span>{book.title}</span>
    </span>
  );
}

/** The work of the page: the Verilog editor or the schematic editor, or a word that there is none. */
function DesignDesk({
  book,
  page,
  done,
  insert,
  onInsertApplied,
  onResult,
}: {
  book: BookDef;
  page: PageDef;
  done: boolean;
  insert: { pageId: string; code: string } | null;
  onInsertApplied: (insert: { pageId: string; code: string }) => void;
  onResult: (result: RunResult | null) => void;
}) {
  const { status, user } = useAccount();
  const owner = user?.id ?? null;
  const task = page.task;
  if (status === 'loading' && (task?.kind === 'sim' || task?.kind === 'circuit')) return null;
  if (task?.kind === 'sim')
    return (
      <VerilogTask
        key={JSON.stringify([owner, page.id])}
        pageId={page.id}
        owner={owner}
        lessonId={task.lessonId}
        given={task.exercise}
        solved={done}
        insert={insert}
        onInsertApplied={onInsertApplied}
        onResult={onResult}
      />
    );
  if (task?.kind === 'circuit')
    return (
      <SchematicTask
        key={JSON.stringify([owner, page.id])}
        owner={owner}
        pageId={page.id}
        exercise={task.exercise}
        solved={done}
        onResult={onResult}
      />
    );
  return (
    <div className="desk-empty">
      <p>
        {t(
          'На этой странице нет задания {kind}. Откройте «Плата», чтобы посмотреть на стол, или идите дальше по уроку.',
          { kind: book.mode === 'verilog' ? t('с кодом') : t('со схемой') },
        )}
      </p>
    </div>
  );
}
