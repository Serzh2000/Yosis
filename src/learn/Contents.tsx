import { BookOpen, Check, ChevronDown, Circle, CircleDot, Search, Trophy, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { GlossaryDialog } from '../components/GlossaryText';
import { t } from '../lib/i18n';
import { achievementTitle } from './achievements';
import type { BookDef } from './content/schema';
import type { Hdl } from '../lib/hdl';
import { bookProgress, lessonState, type BookProgress } from './progress';
import './contents.css';

const normalize = (text: string) => text.toLocaleLowerCase().replaceAll('ё', 'е');
const STATUS = { new: 'не начат', started: 'начат', done: 'пройден' } as const;
const STATUS_ICON = { new: Circle, started: CircleDot, done: Check } as const;

export function Contents({
  book,
  currentLessonId,
  currentPageId,
  progress,
  books,
  achievements,
  hdl,
  onHdl,
  onPickBook,
  onGo,
  onClose,
}: {
  book: BookDef;
  currentLessonId: string | null;
  currentPageId?: string;
  progress: BookProgress;
  books: { id: string; title: string; available: boolean; done: number; total: number }[];
  /** Achievements earned in this book, by id. */
  achievements: string[];
  /** The language of the listings; a select stands next to the books, for a narrow screen. */
  hdl: Hdl;
  onHdl: (next: Hdl) => void;
  onPickBook: (bookId: string) => void;
  onGo: (pageId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<{ bookId: string; chapterId: string | null }>();
  const [glossary, setGlossary] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const chapterPrefix = useId();
  const currentChapter = book.chapters.find((chapter) =>
    chapter.lessons.some((lesson) => lesson.id === currentLessonId),
  );
  const openId =
    open?.bookId === book.id ? open.chapterId : (currentChapter ?? book.chapters[0])?.id;
  const currentLesson = currentChapter?.lessons.find((lesson) => lesson.id === currentLessonId);
  const resume =
    currentLesson?.pages.find((page) => page.id === currentPageId) ?? currentLesson?.pages[0];
  const continueAt =
    resume ??
    book.chapters
      .flatMap((chapter) => chapter.lessons)
      .find((lesson) => lessonState(lesson, progress) !== 'done')?.pages[0];
  const { done, total } = bookProgress(book, progress);
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;
  const chapters = searching
    ? book.chapters
        .map((chapter) => ({
          ...chapter,
          lessons: chapter.lessons.filter((lesson) => {
            const name = normalize(`${chapter.title} ${lesson.title}`);
            return terms.every((term) => name.includes(term));
          }),
        }))
        .filter((chapter) => chapter.lessons.length > 0)
    : book.chapters;
  useEffect(() => {
    list.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
  }, [book.id, currentLessonId]);

  return (
    <>
      <Dialog
        className="dialog learn-contents"
        labelledBy={headingId}
        initialFocus=".learn-contents-search input"
        onClose={onClose}
      >
        <header className="learn-contents-head">
          <h2 id={headingId}>{t('Оглавление')}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Закрыть оглавление')}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="learn-contents-controls">
          {book.id === 'verilog' && (
            <select
              className="learn-contents-book"
              aria-label={t('Язык описания схем')}
              value={hdl}
              onChange={(event) => onHdl(event.target.value as Hdl)}
            >
              <option value="verilog">Verilog</option>
              <option value="systemverilog">SystemVerilog</option>
            </select>
          )}
          <select
            className="learn-contents-book"
            aria-label={t('Книги')}
            value={book.id}
            onChange={(event) => {
              setQuery('');
              onPickBook(event.target.value);
            }}
          >
            {books.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.available}>
                {item.title}
                {!item.available && ` · ${t('скоро')}`}
              </option>
            ))}
          </select>
          <div className="learn-contents-status">
            <div className="learn-contents-progress">
              <span>{t('{done} из {total} заданий', { done, total })}</span>
              <progress
                aria-label={t('Выполненные задания')}
                value={done}
                max={Math.max(1, total)}
              />
            </div>
            {continueAt && (
              <button type="button" className="button primary" onClick={() => onGo(continueAt.id)}>
                {t('Продолжить урок')}
              </button>
            )}
          </div>
          <label className="learn-contents-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={t('Найти главу или урок')}
              placeholder={t('Найти главу или урок')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>

        <div className="learn-contents-list" ref={list}>
          {chapters.map((chapter) => {
            const chapterId = `${chapterPrefix}-${chapter.id}`;
            const expanded = searching || openId === chapter.id;
            const completed = chapter.lessons.filter(
              (lesson) => lessonState(lesson, progress) === 'done',
            ).length;
            return (
              <section key={chapter.id} className="learn-contents-chapter">
                <h3>
                  {searching ? (
                    <span className="learn-contents-chapter-title">{chapter.title}</span>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={chapterId}
                      onClick={() =>
                        setOpen({ bookId: book.id, chapterId: expanded ? null : chapter.id })
                      }
                    >
                      <ChevronDown size={16} aria-hidden="true" />
                      <span>{chapter.title}</span>
                      <small>
                        {t('{done} из {total}', { done: completed, total: chapter.lessons.length })}
                      </small>
                    </button>
                  )}
                </h3>
                <ul id={chapterId} hidden={!expanded}>
                  {expanded &&
                    chapter.lessons.map((lesson) => {
                      const active = lesson.id === currentLessonId;
                      const state = lessonState(lesson, progress);
                      const StatusIcon = STATUS_ICON[state];
                      const target = (active ? resume : undefined) ?? lesson.pages[0];
                      return (
                        <li key={lesson.id}>
                          <button
                            type="button"
                            className="learn-contents-lesson"
                            aria-current={active ? 'step' : undefined}
                            data-state={state}
                            disabled={!target}
                            onClick={() => target && onGo(target.id)}
                          >
                            <StatusIcon size={15} aria-hidden="true" />
                            <span>{lesson.title}</span>
                            <small>
                              {lesson.minutes ? t('{n} мин · ', { n: lesson.minutes }) : ''}
                              {t(STATUS[state])}
                            </small>
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </section>
            );
          })}
          {!chapters.length && (
            <p className="learn-contents-empty" role="status">
              {t('Ничего не найдено. Попробуй другое слово из названия главы или урока.')}
            </p>
          )}
          {!searching && (
            <section className="learn-contents-awards" aria-label={t('Достижения')}>
              <h3>
                <Trophy size={16} aria-hidden="true" />
                <span>{t('Достижения')}</span>
                <small>{achievements.length}</small>
              </h3>
              {achievements.length ? (
                <ul>
                  {achievements.map((id) => (
                    <li key={id}>{achievementTitle(book, id)}</li>
                  ))}
                </ul>
              ) : (
                <p className="learn-contents-empty">
                  {t('Пока нет. Выполни первое задание, и здесь появится первая награда.')}
                </p>
              )}
            </section>
          )}
        </div>

        <footer className="learn-contents-foot">
          <button
            type="button"
            className="button subtle"
            onClick={() => {
              const reference = book.reference[0];
              if (reference) onGo(reference.id);
              else setGlossary(true);
            }}
          >
            <BookOpen size={16} aria-hidden="true" /> {t('Справочник')}
          </button>
        </footer>
      </Dialog>
      {glossary && <GlossaryDialog onClose={() => setGlossary(false)} />}
    </>
  );
}
