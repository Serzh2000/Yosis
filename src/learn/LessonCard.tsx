import { t } from '../lib/i18n';
import { BookOpen, Check, ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { BlockView } from './Blocks';
import { Contents } from './Contents';
import type { BookDef, FlatPage } from './content/schema';
import type { Hdl } from '../lib/hdl';
import type { TelemetryEventName } from './account/telemetry';
import type { BookProgress } from './progress';
import { routeOf, stageInfo, stagesOfLesson } from './stages';
import { localStore } from '../lib/storage';

const OnBoardTask = lazy(() => import('./OnBoardTask'));

const WINDOW_KEY = 'yosis.learn.v1.ui.window';
interface WindowState {
  folded: boolean;
  place: { x: number; y: number } | null;
}
function loadWindow(): WindowState {
  try {
    const saved = JSON.parse(localStore.getItem(WINDOW_KEY) ?? 'null');
    const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
    return {
      folded: saved?.folded === true,
      place: saved?.place && ok(saved.place.x) && ok(saved.place.y) ? saved.place : null,
    };
  } catch {
    return { folded: false, place: null };
  }
}

/** What the task of the open page is doing right now, as the desk sees it. */
export interface TaskStatus {
  /** The items of a checklist and which of them hold on the bench. */
  items: { text: string; ok: boolean }[];
  /** The last check of a circuit or a program: how many cases, how many failed, what went wrong. */
  result: { total: number; failed: number; detail: string } | null;
}

export interface Learning {
  progress: BookProgress;
  status: TaskStatus;
  /** «Задание не выполнено. Всё равно дальше?» is on the page. */
  confirmSkip: boolean;
  onSkipAnswer: (go: boolean) => void;
  /** The books of the app, how far each is, and the way to open another one. */
  books: { id: string; title: string; available: boolean; done: number; total: number }[];
  onPickBook: (bookId: string) => void;
  /** The language of the listings, and the way to change it. */
  hdl: Hdl;
  onHdl: (next: Hdl) => void;
  onAnswer: (pageId: string, choice: number) => void;
  /** One action into the visit journal (a no-op when the browser declined tracking). */
  track: (
    name: TelemetryEventName,
    fields?: { bookId?: string; pageId?: string; detail?: string },
  ) => void;
  /** Achievements the learner has earned in this book, by id. */
  achievements: string[];
  onInsert?: (code: string) => void;
}

/**
 * The card on the left of the lesson screen: one step of the lesson, how far the lesson is, and
 * the way to the next step. It is a window on the desk: it can be folded to its title and dragged
 * out of the way, and it stays where it was left.
 */
export function LessonCard({
  book,
  pages,
  index,
  contentsOpen,
  onTurn,
  onGo,
  onContents,
  onFold,
  learning,
}: {
  book: BookDef;
  pages: FlatPage[];
  index: number;
  contentsOpen: boolean;
  onTurn: (delta: number) => void;
  onGo: (pageId: string) => void;
  onContents: (open: boolean) => void;
  /** The desk makes room for the card while it is open. */
  onFold: (folded: boolean) => void;
  learning: Learning;
}) {
  const flat = pages[index]!;
  const { page, lesson } = flat;
  const [folded, setFolded] = useState(() => loadWindow().folded);
  const [place, setPlace] = useState<WindowState['place']>(() => loadWindow().place);
  useEffect(() => {
    localStore.setItem(WINDOW_KEY, JSON.stringify({ folded, place }));
  }, [folded, place]);
  useEffect(() => onFold(folded), [folded, onFold]);
  const win = useRef<HTMLElement>(null);
  const drag = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, a, input')) return;
    const box = win.current?.getBoundingClientRect();
    const parent = win.current?.offsetParent?.getBoundingClientRect();
    if (!box || !parent) return;
    const grip = { x: event.clientX - box.left, y: event.clientY - box.top };
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (at: globalThis.PointerEvent) =>
      setPlace({
        x: Math.min(Math.max(0, at.clientX - grip.x - parent.left), parent.width - 80),
        y: Math.min(Math.max(0, at.clientY - grip.y - parent.top), parent.height - 48),
      });
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  const steps = lesson?.pages ?? [];
  const at = Math.max(
    0,
    steps.findIndex((item) => item.id === page.id),
  );
  const done = learning.progress.done.includes(page.id);
  const chapterLessons = flat.chapter?.lessons ?? [];
  const where = lesson
    ? t('{chapter} · урок {n} из {total}', {
        chapter: flat.chapter?.title ?? t('Урок'),
        n: chapterLessons.indexOf(lesson) + 1,
        total: chapterLessons.length,
      })
    : `${book.title} · ${t('Справочник')}`;
  const stageIds = stagesOfLesson(steps);
  const route = routeOf(stageIds);
  const here = stageIds[at] ?? 'idea';
  const hereAt = route.findIndex((stop) => stop.stage.id === here);
  const inStage = route[hereAt];
  const nextStage = stageIds[at + 1];
  const nextLabel =
    lesson && at === steps.length - 1
      ? t('К следующему уроку')
      : nextStage && nextStage !== here
        ? stageInfo(nextStage).to
        : t('Дальше');
  const { status } = learning;
  const task = page.task;
  // The text of a task is written on the page as formatted text; the box does not repeat it.
  const taskOnPage =
    !!task &&
    page.blocks.some((block) => block.kind === 'text' && block.md.trim() === task.text.trim());
  // Hints come one at a time, from a nudge to almost the answer; a new page starts again.
  const [asked, setAsked] = useState({ page: '', shown: 0 });
  // Wrong choices of a quiz stay crossed; a wrong answer closes the options for a while, longer
  // each time, so the question is not solved by trying every option in turn.
  const [misses, setMisses] = useState<Record<string, number[]>>({});
  const [locked, setLocked] = useState({ page: '', until: 0 });
  const [now, setNow] = useState(Date.now());
  const waiting = locked.page === page.id ? Math.max(0, locked.until - now) : 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 250);
    return () => clearTimeout(timer);
  }, [waiting]);
  const quizBlock = page.blocks.find((block) => block.kind === 'quiz');
  const chosen = quizBlock?.kind === 'quiz' ? learning.progress.quiz[page.id] : undefined;
  const missed = misses[page.id] ?? [];
  // A wrong choice kept from an earlier visit counts as tried as well.
  const tried =
    quizBlock?.kind === 'quiz' &&
    chosen !== undefined &&
    chosen !== quizBlock.answer &&
    !missed.includes(chosen)
      ? [...missed, chosen]
      : missed;
  const answer = (choice: number) => {
    learning.onAnswer(page.id, choice);
    if (quizBlock?.kind !== 'quiz' || choice === quizBlock.answer) return;
    setMisses((all) => ({ ...all, [page.id]: [...tried, choice] }));
    setNow(Date.now());
    setLocked({ page: page.id, until: Date.now() + (tried.length ? 8000 : 4000) });
  };
  const reread = () => steps[0] && onGo(steps[0].id);
  const hints = task && (task.kind === 'sim' || task.kind === 'circuit') ? (task.hints ?? []) : [];
  const shown = asked.page === page.id ? Math.min(asked.shown, hints.length) : 0;
  // The confirmation pops over the very «Дальше» the learner just pressed, and both are called
  // alike: a second click of a double click would confirm the skip. The confirm takes a moment
  // to arm, so only a deliberate second press goes through.
  const [skipArmed, setSkipArmed] = useState(false);
  useEffect(() => {
    if (!learning.confirmSkip) return;
    setSkipArmed(false);
    const timer = window.setTimeout(() => setSkipArmed(true), 500);
    return () => window.clearTimeout(timer);
  }, [learning.confirmSkip]);
  // The check may still land while the question is on the screen: the task is done, and the
  // question about leaving it undone is out of date.
  useEffect(() => {
    if (done && learning.confirmSkip) learning.onSkipAnswer(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  return (
    <section
      ref={win}
      className={'lc' + (folded ? ' is-folded' : '')}
      aria-label={t('Книга «{title}»', { title: book.title })}
      style={place ? { left: place.x, top: place.y } : undefined}
    >
      <header className="lc-head">
        <div className="lc-tools" onPointerDown={drag}>
          <small>{where}</small>
          <span className="lc-tool-buttons">
            <button
              type="button"
              aria-label={folded ? t('Развернуть урок') : t('Свернуть урок')}
              title={folded ? t('Развернуть') : t('Свернуть')}
              aria-expanded={!folded}
              onClick={() => setFolded((value) => !value)}
            >
              {folded ? <Plus size={17} /> : <Minus size={17} />}
            </button>
            <button
              type="button"
              aria-label={t('Оглавление')}
              title={t('Оглавление · Home')}
              onClick={() => onContents(!contentsOpen)}
            >
              <BookOpen size={17} />
            </button>
          </span>
        </div>
        <h2>{lesson?.title ?? t('Справочник')}</h2>
        {route.length > 1 ? (
          <nav
            className="lc-route"
            aria-label={t('Этапы урока')}
            style={{ '--stops': route.length } as CSSProperties}
          >
            {route.map((stop, k) => {
              const state = k < hereAt ? 'done' : k === hereAt ? 'now' : undefined;
              return (
                <button
                  key={stop.stage.id}
                  type="button"
                  className={'lc-stop' + (state ? ' is-' + state : '')}
                  aria-current={k === hereAt ? 'step' : undefined}
                  title={`${stop.stage.label}: ${stop.stage.verb}`}
                  onClick={() => steps[stop.first] && onGo(steps[stop.first]!.id)}
                >
                  <span className="lc-stop-n">
                    {state === 'done' ? <Check size={13} strokeWidth={3} /> : k + 1}
                  </span>
                  <span className="lc-stop-text">
                    <b>{stop.stage.label}</b>
                    <small>{stop.stage.verb}</small>
                  </span>
                </button>
              );
            })}
          </nav>
        ) : null}
      </header>
      <article key={page.id} className="lc-body" data-done={done || undefined}>
        {page.title ? <h3 className="lc-page-title">{page.title}</h3> : null}
        <div className="lc-blocks">
          {page.blocks.map((block, k) => {
            // A worked answer waits for the page whose task opens it.
            const gate = block.kind === 'code' ? block.unlockedBy : undefined;
            return (
              <BlockView
                key={k}
                block={block}
                quiz={
                  block.kind === 'quiz'
                    ? {
                        chosen,
                        wrong: tried,
                        wait: Math.ceil(waiting / 1000),
                        onAnswer: answer,
                        onReread: reread,
                      }
                    : undefined
                }
                unlocked={!gate || learning.progress.done.includes(gate)}
                onInsert={learning.onInsert}
              />
            );
          })}
        </div>
        {task ? (
          <section className={'lc-task' + (done ? ' done' : '')} aria-label={t('Задание')}>
            <span className="lc-task-mark" aria-hidden="true">
              {done ? <Check size={14} strokeWidth={3} /> : null}
            </span>
            <div className="lc-task-body">
              <p>
                <strong>{done ? t('Задание выполнено') : t('Задание')}</strong>
                {task.kind !== 'quiz' && !taskOnPage ? <> · {task.text}</> : null}
              </p>
              {status.items.length ? (
                <ul className="lc-checklist" aria-label={t('Что нужно сделать')}>
                  {status.items.map((item) => (
                    <li key={item.text} className={item.ok ? 'on' : ''}>
                      <span className="lc-check-mark" aria-hidden="true">
                        {item.ok ? <Check size={12} strokeWidth={3} /> : null}
                      </span>
                      {item.text}
                    </li>
                  ))}
                </ul>
              ) : null}
              {status.result ? (
                <p
                  className={
                    'lc-task-line ' +
                    (status.result.total === 0
                      ? 'error'
                      : status.result.failed === 0
                        ? 'passed'
                        : 'failed')
                  }
                  role="status"
                >
                  {status.result.total === 0
                    ? status.result.detail
                    : status.result.failed === 0
                      ? t('Все проверки прошли: {n} из {total}.', {
                          n: status.result.total,
                          total: status.result.total,
                        })
                      : t('Прошло {n} из {total}. {detail}', {
                          n: status.result.total - status.result.failed,
                          total: status.result.total,
                          detail: status.result.detail,
                        })}
                </p>
              ) : null}
              {task.kind === 'sim' || task.kind === 'circuit' ? (
                <p className="lc-task-note">
                  {/* True on the bench and on a phone alike: the button sits by the work area. */}
                  {t('Кнопка «Проверить»')}
                  {task.kind === 'circuit' ? t(' — под схемой') : t(' — под кодом')}.
                </p>
              ) : null}
              {hints.slice(0, shown).map((hint, at) => (
                <p key={at} className="lc-hint">
                  <b>{t('Подсказка {n}.', { n: at + 1 })}</b> {hint}
                </p>
              ))}
              {!done && shown < hints.length ? (
                <button
                  type="button"
                  className="lc-hint-button"
                  onClick={() => {
                    learning.track('hint_open', { pageId: page.id, detail: String(shown + 1) });
                    setAsked({ page: page.id, shown: shown + 1 });
                  }}
                >
                  {shown === 0 ? t('Нужна подсказка') : t('Ещё подсказку')}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
        {(task?.kind === 'sim' || task?.kind === 'circuit') &&
        !page.blocks.some((block) => block.kind === 'onboard') ? (
          <Suspense fallback={null}>
            <OnBoardTask
              key={page.id}
              pageId={page.id}
              task={task}
              title={lesson?.title ?? page.id}
            />
          </Suspense>
        ) : null}
      </article>
      <footer className="lc-foot">
        <button
          type="button"
          aria-label={t('Назад')}
          disabled={index === 0}
          onClick={() => onTurn(-1)}
        >
          <ChevronLeft size={18} /> {t('Назад')}
        </button>
        {inStage && inStage.count > 1 ? (
          <span className="lc-count" aria-label={t('Страница этапа')}>
            {at - inStage.first + 1} / {inStage.count}
          </span>
        ) : null}
        <button
          type="button"
          className="lc-next"
          aria-label={t('Вперёд')}
          disabled={index === pages.length - 1}
          onClick={() => onTurn(1)}
        >
          {nextLabel} <ChevronRight size={18} />
        </button>
      </footer>
      {learning.confirmSkip ? (
        <div className="lc-confirm" role="alertdialog" aria-label={t('Задание не выполнено')}>
          <p>
            <strong>{t('Задание не выполнено.')}</strong>
            {t(' Всё равно дальше?')}
          </p>
          <div className="lc-confirm-row">
            <button type="button" autoFocus onClick={() => learning.onSkipAnswer(false)}>
              {t('Остаться')}
            </button>
            <button type="button" disabled={!skipArmed} onClick={() => learning.onSkipAnswer(true)}>
              {t('Дальше')}
            </button>
          </div>
        </div>
      ) : null}
      {contentsOpen ? (
        <Contents
          currentPageId={page.id}
          book={book}
          currentLessonId={lesson?.id ?? null}
          progress={learning.progress}
          books={learning.books}
          achievements={learning.achievements}
          hdl={learning.hdl}
          onHdl={learning.onHdl}
          onPickBook={(id) => {
            onContents(false);
            learning.onPickBook(id);
          }}
          onGo={(id) => {
            onGo(id);
            onContents(false);
          }}
          onClose={() => onContents(false)}
        />
      ) : null}
    </section>
  );
}
