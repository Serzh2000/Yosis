// The «Сессии» tab of the teacher's cabinet: the visit journals of learners and guests, and the
// history of successful sign-ins. Built after the Pioneer simulator's session reports.
import { useEffect, useMemo, useState } from 'react';
import type { WireVisit } from '../../../shared/telemetry';
import { t } from '../../lib/i18n';
import { books } from '../content/books';
import { flattenBook } from '../content/schema';
import { api, type AccessEntry } from './api';
import { activeSecondsInWords, ago, describeEvent } from './cabinet-logic';

const timeOf = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Where an event happened, in the words of the contents: the lesson, or the book itself. */
const places = new Map(
  books.flatMap((book) => [
    [book.id, book.title] as const,
    ...flattenBook(book).map(({ page, lesson }) => [page.id, lesson?.title ?? book.title] as const),
  ]),
);
const placeOf = (pageId?: string, bookId?: string) =>
  places.get(pageId ?? '') ?? places.get(bookId ?? '') ?? pageId ?? '';

function VisitCard({ visit, onClose }: { visit: WireVisit; onClose: () => void }) {
  return (
    <section className="acct-card" aria-label={t('Карточка визита')}>
      <div className="acct-toolbar">
        <h3 style={{ margin: 0 }}>
          {visit.userName
            ? t('Визит ученика {name}', { name: visit.userName })
            : t('Гостевой визит')}
        </h3>
        <button type="button" className="acct-btn" onClick={onClose}>
          {t('Закрыть')}
        </button>
      </div>
      <p className="acct-note">
        {t('Начало')}: {timeOf(visit.startedAt)} · {t('Последнее действие')}: {timeOf(visit.lastAt)}{' '}
        ({ago(visit.lastAt)}) · {t('Активное время')}: {activeSecondsInWords(visit.activeSeconds)} ·{' '}
        {t('Событий')}: {visit.eventCount}
        {visit.errorCount ? ` · ${t('ошибок')}: ${visit.errorCount}` : ''}
        {visit.userId ? '' : ` · ${t('гость')}`}
      </p>
      <p className="acct-note">
        {t('Устройство')}: {visit.device.browser}, {visit.device.os} · {t('Пришли с')}:{' '}
        {visit.sourceHost || t('прямой адрес')} · IP: {visit.ip}
        {visit.automated ? ` · ${t('без признаков человека')}` : ''}
      </p>
      <div className="acct-scroll">
        <table className="acct-table">
          <tbody>
            {visit.events
              .slice()
              .reverse()
              .map((event) => (
                <tr key={event.seq}>
                  <td style={{ whiteSpace: 'nowrap' }}>{timeOf(event.at)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {describeEvent(event.name, event.detail).trim()}
                  </td>
                  <td>{placeOf(event.pageId, event.bookId)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function SessionsPanel() {
  const [kind, setKind] = useState<'user' | 'guest'>('user');
  const [visits, setVisits] = useState<WireVisit[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const [showAutomated, setShowAutomated] = useState(false);
  const [history, setHistory] = useState<AccessEntry[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let alive = true;
    setVisits(null);
    api
      .telemetryVisits(kind, { errors: onlyMistakes, all: showAutomated })
      .then((data) => {
        if (alive) setVisits(data.visits);
      })
      .catch((error) => {
        if (alive) setProblem(String((error as Error).message));
      });
    return () => {
      alive = false;
    };
  }, [kind, onlyMistakes, showAutomated]);

  useEffect(() => {
    if (!showHistory || history) return;
    api
      .accessHistory()
      .then((data) => setHistory(data.entries))
      .catch((error) => setProblem(String((error as Error).message)));
  }, [showHistory, history]);

  const selectedVisit = useMemo(() => {
    if (!selected) return null;
    return visits?.find((visit) => visit.id === selected) ?? null;
  }, [selected, visits]);

  return (
    <>
      {problem ? (
        <p role="alert" className="acct-note">
          {problem}
        </p>
      ) : null}
      <div className="acct-filters">
        <div className="acct-seg" role="group" aria-label={t('Чьи визиты')}>
          {(
            [
              ['user', t('Ученики')],
              ['guest', t('Гости')],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>
              {label}
            </button>
          ))}
        </div>
        <label>
          <input
            type="checkbox"
            checked={onlyMistakes}
            onChange={(event) => setOnlyMistakes(event.target.checked)}
          />
          {t('только с ошибками')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={showAutomated}
            onChange={(event) => setShowAutomated(event.target.checked)}
          />
          {t('показать открытия без человека')}
        </label>
      </div>
      {selectedVisit ? (
        <VisitCard visit={selectedVisit} onClose={() => setSelected(null)} />
      ) : (
        <section className="acct-card" aria-label={t('Журналы визитов')}>
          <h2>{t('Сессии')}</h2>
          {visits === null ? (
            <p role="status">{t('Загрузка…')}</p>
          ) : visits.length === 0 ? (
            <p>{t('Визитов пока нет.')}</p>
          ) : (
            <div className="acct-scroll">
              <table className="acct-table">
                <thead>
                  <tr>
                    <th>{t('Кто')}</th>
                    <th>{t('Начало')}</th>
                    <th>{t('Последнее действие')}</th>
                    <th>{t('Активное время')}</th>
                    <th>{t('Событий')}</th>
                    <th>{t('Ошибок')}</th>
                    <th>{t('Устройство')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visits.map((visit) => {
                    return (
                      <tr
                        key={visit.id}
                        onClick={() => setSelected(visit.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td>
                          {visit.userName ?? t('Гость')}
                          {visit.automated ? ` · ${t('без человека')}` : ''}
                        </td>
                        <td>{timeOf(visit.startedAt)}</td>
                        <td>
                          {timeOf(visit.lastAt)} ({ago(visit.lastAt)})
                        </td>
                        <td>{activeSecondsInWords(visit.activeSeconds)}</td>
                        <td>{visit.eventCount}</td>
                        <td style={visit.errorCount ? { color: 'var(--warn-rule)' } : undefined}>
                          {visit.errorCount}
                        </td>
                        <td>
                          {visit.device.browser}, {visit.device.os}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <section className="acct-card">
        <div className="acct-toolbar">
          <h2 style={{ margin: 0 }}>{t('Входы в аккаунт')}</h2>
          <button
            type="button"
            className="acct-btn"
            onClick={() => setShowHistory((now) => !now)}
            aria-expanded={showHistory}
          >
            {showHistory ? t('Свернуть') : t('Показать')}
          </button>
        </div>
        {showHistory ? (
          history === null ? (
            <p role="status">{t('Загрузка…')}</p>
          ) : history.length === 0 ? (
            <p>{t('Входов за неделю не было.')}</p>
          ) : (
            <div className="acct-scroll">
              <table className="acct-table">
                <thead>
                  <tr>
                    <th>{t('Время')}</th>
                    <th>{t('Событие')}</th>
                    <th>{t('Логин')}</th>
                    <th>{t('Устройство')}</th>
                    <th>{t('IP')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((entry, at) => (
                    <tr key={`${entry.at}-${at}`}>
                      <td>{timeOf(entry.at)}</td>
                      <td>{entry.kind === 'login' ? t('Вход') : t('Регистрация')}</td>
                      <td>{entry.login}</td>
                      <td>
                        {entry.device.browser}, {entry.device.os}
                      </td>
                      <td>{entry.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </section>
    </>
  );
}
