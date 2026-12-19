import { t } from '../lib/i18n';
import { BookOpen, Lock } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { partById } from '../lib/lab/catalog';
import type { Block } from './content/schema';
import { OnBoard } from './OnBoard';

/** `code` and **bold** inside a line. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
      return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

/** Limited markdown: paragraphs, bullet lists, **bold** and `code`. */
export function Markdown({ md }: { md: string }) {
  const groups = md.trim().split(/\n{2,}/);
  return (
    <>
      {groups.map((group, index) => {
        const lines = group.split('\n');
        if (lines.every((line) => /^\s*[-•]\s+/.test(line)))
          return (
            <ul key={index}>
              {lines.map((line, i) => (
                <li key={i}>{inline(line.replace(/^\s*[-•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        return <p key={index}>{inline(lines.join(' '))}</p>;
      })}
    </>
  );
}

/** The state of a quiz: what was tried, whether its options are open, and what answering does. */
export interface QuizView {
  /** The option chosen last, if any. */
  chosen?: number;
  /** Options that were tried and were wrong; they stay crossed out. */
  wrong: number[];
  /** Seconds until the options open again after a wrong answer; 0 while they are open. */
  wait: number;
  onAnswer: (choice: number) => void;
  /** Opens the first page of the lesson. */
  onReread: () => void;
}

export function BlockView({
  block,
  quiz,
  unlocked = true,
  onInsert,
}: {
  block: Block;
  /** The quiz of the page, when the block is one. */
  quiz?: QuizView;
  /** Whether a listing that waits for a task (`unlockedBy`) may be read. */
  unlocked?: boolean;
  onInsert?: (code: string) => void;
}) {
  switch (block.kind) {
    case 'text':
      return (
        <div className="learn-text">
          <Markdown md={block.md} />
        </div>
      );
    case 'image':
      return (
        <figure className="learn-figure">
          <img src={block.src} alt={block.alt} />
          {block.caption ? <figcaption>{block.caption}</figcaption> : null}
        </figure>
      );
    case 'code':
      return (
        <figure className="learn-code">
          {block.caption ? <figcaption>{block.caption}</figcaption> : null}
          {unlocked ? (
            <>
              <pre>
                <code>{block.code}</code>
              </pre>
              {block.insertable && onInsert ? (
                <button
                  type="button"
                  className="button subtle"
                  onClick={() => onInsert(block.code)}
                >
                  {t('В редактор')}
                </button>
              ) : null}
            </>
          ) : (
            <p className="learn-locked" role="note">
              <Lock size={15} aria-hidden="true" />{' '}
              {t('Разбор откроется, когда задание будет выполнено.')}
            </p>
          )}
        </figure>
      );
    case 'quiz': {
      const view = quiz!;
      const solved = view.chosen === block.answer;
      const tried = solved ? [] : view.wrong;
      const last = tried[tried.length - 1];
      // A second miss earns the explanation of the right answer as a stronger clue.
      const clue =
        last === undefined
          ? ''
          : (block.feedback?.[last] ?? (tried.length > 1 ? block.explain : ''));
      return (
        <div className="learn-quiz" data-state={solved ? 'solved' : view.wait ? 'paused' : 'open'}>
          <p className="learn-quiz-q">{block.question}</p>
          <div
            className="learn-quiz-options"
            role="radiogroup"
            aria-label={block.question}
            onKeyDown={(event) => {
              const previous = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
              const next = event.key === 'ArrowDown' || event.key === 'ArrowRight';
              if (!previous && !next) return;
              event.preventDefault();
              const options = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
              );
              const index = options.findIndex((option) => option === event.target);
              if (index === -1) return;
              const offset = previous ? -1 : 1;
              options[(index + offset + options.length) % options.length]?.focus();
            }}
          >
            {block.options.map((option, index) => {
              const state = solved
                ? index === block.answer
                  ? 'right'
                  : 'dim'
                : index === last
                  ? 'wrong'
                  : tried.includes(index)
                    ? 'tried'
                    : '';
              const closed = solved || view.wait > 0 || tried.includes(index);
              return (
                <button
                  key={index}
                  type="button"
                  role="radio"
                  aria-checked={view.chosen === index}
                  disabled={closed}
                  className={`learn-option ${state}`}
                  onClick={() => view.onAnswer(index)}
                >
                  {option}
                </button>
              );
            })}
          </div>
          {solved ? (
            <p className="learn-quiz-note right">
              {t('Верно. ')}
              {block.explain}
            </p>
          ) : last !== undefined ? (
            <div className="learn-quiz-note wrong">
              <p>
                {t('Пока не то. ')}
                {clue || t('Перечитай объяснение и подумай, что произойдёт на самом деле.')}
              </p>
              <div className="learn-quiz-help">
                <button type="button" className="button subtle" onClick={view.onReread}>
                  <BookOpen size={14} aria-hidden="true" /> {t('Перечитать теорию')}
                </button>
                {view.wait > 0 ? (
                  <span className="learn-quiz-wait" role="status">
                    {t('Ответить снова можно через {n} с', { n: view.wait })}
                  </span>
                ) : (
                  <span className="learn-quiz-wait">{t('Попробуй ещё раз.')}</span>
                )}
              </div>
            </div>
          ) : null}
        </div>
      );
    }
    case 'onboard':
      return <OnBoard lessonId={block.lessonId} title={block.title} />;
    case 'parts':
      return (
        <p className="learn-parts">
          {t('Понадобятся:')}{' '}
          <strong>
            {block.items
              .map((item) => `${partById.get(item.def)?.title ?? item.def} × ${item.count}`)
              .join(', ')}
          </strong>
          {t('. Они есть в списке слева на столе.')}
        </p>
      );
  }
}
