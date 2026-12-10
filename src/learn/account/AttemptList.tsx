import { countLabel, t, withUrlLanguage } from '../../lib/i18n';
import type { Attempt } from './api';
import { dateLocale } from './cabinet-logic';

/**
 * Checks of the learner's work, newest first, with the verdict, the message and the code. The
 * same list is the learner's own history and what the teacher sees about a student.
 */
export function AttemptList({
  attempts,
  describe,
  codeLabel,
  link,
  limit,
}: {
  attempts: Attempt[];
  describe: (attempt: Attempt) => string;
  /** The title of the code box: «Мой код» for the learner, «Код ученика» for the teacher. */
  codeLabel: string;
  /** Where the lesson of a check opens (the learner's own list). */
  link?: (attempt: Attempt) => string;
  /** Show so many lines; the rest open with a button. */
  limit?: number;
}) {
  if (!attempts.length) return <p>{t('Проверок пока не было.')}</p>;
  const shown = limit ? attempts.slice(0, limit) : attempts;
  const rest = attempts.slice(shown.length);
  const item = (attempt: Attempt, at: number) => (
    <li key={attempt.id ?? at} className={attempt.solved ? 'ok' : 'fail'}>
      <p>
        <strong>
          {attempt.solved ? t('Прошла') : attempt.error ? t('Не запустилась') : t('Не прошла')}
        </strong>{' '}
        {new Date(attempt.at).toLocaleString(dateLocale())} · {describe(attempt)}
        {attempt.total
          ? ' · ' +
            (attempt.solved
              ? t('{n} из {total} проверок прошли', { n: attempt.total, total: attempt.total })
              : t('{failed} из {total} проверок не прошли', {
                  failed: attempt.failed,
                  total: attempt.total,
                }))
          : ''}
        {link ? (
          <>
            {' · '}
            <a className="acct-link" href={withUrlLanguage(link(attempt))}>
              {t('Открыть задание')}
            </a>
          </>
        ) : null}
      </p>
      {attempt.error || attempt.detail ? (
        <p className="acct-meta">{attempt.error ?? attempt.detail}</p>
      ) : null}
      {attempt.code ? (
        <details>
          <summary>{codeLabel}</summary>
          <pre>{attempt.code}</pre>
          <button
            type="button"
            className="acct-link"
            onClick={() => void navigator.clipboard?.writeText(attempt.code ?? '')}
          >
            {t('Скопировать')}
          </button>
        </details>
      ) : null}
    </li>
  );
  return (
    <>
      <ul className="acct-attempts">{shown.map(item)}</ul>
      {rest.length ? (
        <details className="acct-fold">
          <summary>
            {t('Ещё {count}', { count: countLabel(rest.length, ['запись', 'записи', 'записей']) })}
          </summary>
          <ul className="acct-attempts">
            {rest.map((attempt, at) => item(attempt, at + shown.length))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
