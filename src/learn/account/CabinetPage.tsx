import { countLabel, t, withUrlLanguage } from '../../lib/i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTheme } from '../../hooks/useTheme';
import type { WireProgress } from '../../../shared/learn-sync';
import { books } from '../content/books';
import { flattenBook } from '../content/schema';
import { bookProgress } from '../progress';
import { learnRoutePath } from '../routes';
import { ApiError, api, type Attempt } from './api';
import { AccountProvider, useAccount } from './AccountProvider';
import { Message, ProfileCard } from './ProfileCard';
import { fromWire } from './sync';
import { activityOf, describePage, resumePlace } from './cabinet-logic';
import { ActivityPanel } from './ActivityPanel';
import { AttemptList } from './AttemptList';
import { LevelBar } from './Level';
import { loadBestPoints, loadMedals, saveBestPoints, saveMedals } from './medal-store';
import { TeacherCabinet } from './TeacherCabinet';

export type CabinetView = 'cabinet' | 'teacher';

/** The frame of both cabinets: a way back to the book, the title and who is signed in. */
export function CabinetFrame({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const account = useAccount();
  useEffect(() => {
    const previous = document.title;
    document.title = t('{title} — Logra', { title });
    return () => {
      document.title = previous;
    };
  }, [title]);
  return (
    <div className="mcu-studio acct-page">
      <header className="acct-top">
        <a className="acct-back" href={withUrlLanguage('/learn')}>
          {t('← К учебнику')}
        </a>
        <h1>{title}</h1>
        {account.user ? (
          <span className="acct-who">
            {account.user.displayName}
            <button
              type="button"
              className="acct-link"
              onClick={() =>
                void account.signOut().then((ok) => {
                  if (ok) location.href = withUrlLanguage('/learn');
                })
              }
            >
              {t('Выйти')}
            </button>
          </span>
        ) : null}
      </header>
      <main className={'acct-main' + (wide ? ' wide' : '')}>{children}</main>
    </div>
  );
}

function SignInPrompt({ text }: { text: string }) {
  const account = useAccount();
  return (
    <section className="acct-card">
      <p>{text}</p>
      <button type="button" className="acct-primary" onClick={account.openAuth}>
        {t('Войти или создать аккаунт')}
      </button>
    </section>
  );
}

/** «Мой кабинет»: where to continue, how far each book is, what the teacher credited, the profile. */
function StudentCabinet() {
  const account = useAccount();
  const user = account.user!;
  const [wire, setWire] = useState<WireProgress | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  // What the account remembers: medals earned once and the most points seen, on any device.
  const [remote, setRemote] = useState<{ medals: string[]; best: number } | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    api
      .myAttempts()
      .then((answer) => {
        setAttempts(answer.attempts);
        setRemote({ medals: answer.medals ?? [], best: answer.bestPoints ?? 0 });
      })
      .catch(() => undefined);
    api
      .progress()
      .then((answer) => setWire(answer.books))
      .catch((error) =>
        setProblem(error instanceof ApiError ? error.message : t('Не удалось загрузить прогресс.')),
      );
  }, []);

  const place = useMemo(() => resumePlace(user.id, books), [user.id]);
  const placeBook = books.find((book) => book.id === place.bookId)!;
  const placeLesson = flattenBook(placeBook).find(({ page }) => page.id === place.pageId)?.lesson;

  const medalIds = useMemo(
    () => [...new Set([...loadMedals(user.id), ...(remote?.medals ?? [])])],
    [user.id, remote],
  );
  const floor = Math.max(loadBestPoints(user.id), remote?.best ?? 0);
  const stats = useMemo(
    () => activityOf(wire ?? {}, attempts, Date.now(), medalIds, floor),
    [wire, attempts, medalIds, floor],
  );
  const earnedMedals = stats.achievements.filter((item) => item.earned);
  // A medal and a level are kept once earned, even if the data behind them shrinks later.
  useEffect(() => {
    if (!wire) return;
    saveMedals(
      user.id,
      earnedMedals.map((item) => item.id),
    );
    saveBestPoints(user.id, stats.xp.points);
    // Up to the account, so another device shows the same medals and level.
    if (!remote) return;
    const ids = earnedMedals.map((item) => item.id);
    if (ids.every((id) => remote.medals.includes(id)) && stats.xp.points <= remote.best) return;
    api
      .rememberMedals(ids, stats.xp.points, user.id)
      .then((answer) => setRemote({ medals: answer.medals, best: answer.bestPoints }))
      .catch(() => undefined);
  }, [wire, user.id, earnedMedals, stats.xp.points, remote]);

  const credits = useMemo(() => {
    const out: { key: string; text: string; note?: string }[] = [];
    for (const book of books) {
      const done = wire?.[book.id]?.done ?? {};
      for (const [pageId, item] of Object.entries(done))
        if (item.by === 'teacher')
          out.push({
            key: `${book.id}/${pageId}`,
            text: `${book.title}: ${describePage(book, pageId)}`,
            note: item.note,
          });
    }
    return out;
  }, [wire]);

  return (
    <>
      {user.mustChangePassword ? (
        <section className="acct-card warn" role="status">
          <p>{t('Пароль тебе выдал учитель. Задай свой в блоке «Профиль» ниже.')}</p>
        </section>
      ) : null}
      <section className="acct-card" aria-labelledby="acct-continue">
        <h2 id="acct-continue">{t('Продолжить')}</h2>
        <p>
          {placeBook.title}
          {placeLesson ? `: ${placeLesson.title}` : ''}
        </p>
        <a className="acct-primary as-link" href={withUrlLanguage(learnRoutePath(place))}>
          {t('Продолжить с этого места')}
        </a>
      </section>
      {wire ? (
        <section className="acct-card" aria-labelledby="acct-level">
          <h2 id="acct-level">{t('Уровень')}</h2>
          <LevelBar xp={stats.xp} />
        </section>
      ) : null}
      <ul className="acct-stats" aria-label={t('Коротко о тебе')}>
        <li>
          <strong>{stats.tasks}</strong>{' '}
          {countLabel(stats.tasks, [
            'задание выполнено',
            'задания выполнено',
            'заданий выполнено',
          ]).replace(/^\d+ /, '')}
        </li>
        <li>
          <strong>{stats.streak}</strong>{' '}
          {countLabel(stats.streak, ['день', 'дня', 'дней']).replace(/^\d+ /, '')} {t('подряд')}
        </li>
        <li>
          <strong>
            {earnedMedals.length}/{stats.achievements.length}
          </strong>{' '}
          {countLabel(earnedMedals.length, ['медаль', 'медали', 'медалей']).replace(/^\d+ /, '')}
        </li>
      </ul>
      <section className="acct-card" aria-labelledby="acct-progress">
        <h2 id="acct-progress">{t('Прогресс по книгам')}</h2>
        {problem ? <Message text={problem} bad /> : null}
        <ul className="acct-books">
          {books
            .filter((book) => book.available)
            .map((book) => {
              const share = bookProgress(
                book,
                wire
                  ? fromWire(wire[book.id] ?? { done: {}, skipped: {}, quiz: {} }).progress
                  : { done: [], skipped: [], quiz: {} },
              );
              const percent = share.total ? Math.round((share.done / share.total) * 100) : 0;
              return (
                <li key={book.id}>
                  <span className="acct-book-name">{book.title}</span>
                  <progress
                    value={share.done}
                    max={Math.max(share.total, 1)}
                    aria-label={`${book.title}: ${percent}%`}
                  />
                  <span className="acct-book-count">
                    {t('{done} из {total} заданий', { done: share.done, total: share.total })}
                  </span>
                </li>
              );
            })}
        </ul>
        {credits.length ? (
          <>
            <h3>{t('Засчитал учитель')}</h3>
            <ul className="acct-credits">
              {credits.map((credit) => (
                <li key={credit.key}>
                  {credit.text}
                  {credit.note ? <q>{credit.note}</q> : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      <section className="acct-card" aria-labelledby="acct-activity">
        <h2 id="acct-activity">{t('Активность и медали')}</h2>
        <ActivityPanel wire={wire ?? {}} attempts={attempts} medals={medalIds} />
      </section>
      <section className="acct-card" aria-labelledby="acct-history">
        <h2 id="acct-history">{t('История проверок')}</h2>
        <p className="acct-meta">
          {t('Код сохраняется у последних проверок. Его видишь ты и твой учитель.')}
        </p>
        <AttemptList
          attempts={attempts}
          limit={8}
          codeLabel={t('Мой код')}
          link={(attempt) => learnRoutePath({ bookId: attempt.bookId, pageId: attempt.pageId })}
          describe={(attempt) => {
            const book = books.find((item) => item.id === attempt.bookId);
            return `${book?.title ?? attempt.bookId}: ${describePage(book, attempt.pageId)}`;
          }}
        />
      </section>
      <ProfileCard />
    </>
  );
}

function Body({ view }: { view: CabinetView }) {
  const account = useAccount();
  const title = view === 'teacher' ? t('Кабинет учителя') : t('Мой кабинет');
  let content: ReactNode;
  if (account.status === 'loading') content = <p role="status">{t('Загрузка…')}</p>;
  else if (account.status === 'off')
    content = (
      <section className="acct-card">
        <p>
          {t(
            'Аккаунты на этом сервере не включены. Учебник работает без них: прогресс хранится в браузере.',
          )}
        </p>
      </section>
    );
  else if (!account.user)
    content = (
      <SignInPrompt
        text={
          view === 'teacher'
            ? t('Кабинет учителя открывается после входа.')
            : t(
                'Кабинет открывается после входа. Без аккаунта прогресс хранится только в этом браузере.',
              )
        }
      />
    );
  else if (view === 'teacher')
    content =
      account.user.role === 'teacher' ? (
        <TeacherCabinet key={account.user.id} teacherId={account.user.id} />
      ) : (
        <section className="acct-card">
          <p>{t('Кабинет учителя доступен только учителю.')}</p>
          <a className="acct-link" href={withUrlLanguage('/learn/cabinet')}>
            {t('Мой кабинет')}
          </a>
        </section>
      );
  else
    content =
      account.user.role === 'teacher' ? (
        <section className="acct-card">
          <p>{t('Ты вошёл как учитель.')}</p>
          <a className="acct-primary as-link" href={withUrlLanguage('/learn/teacher')}>
            {t('Открыть кабинет учителя')}
          </a>
        </section>
      ) : (
        <StudentCabinet key={account.user?.id} />
      );
  return (
    <CabinetFrame title={title} wide={view === 'teacher'}>
      {content}
    </CabinetFrame>
  );
}

export default function CabinetPage({ view }: { view: CabinetView }) {
  useTheme();
  return (
    <AccountProvider>
      <Body view={view} />
    </AccountProvider>
  );
}
