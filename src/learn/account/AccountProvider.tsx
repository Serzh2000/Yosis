import { t } from '../../lib/i18n';
import { localStore } from '../../lib/storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { books } from '../content/books';
import { api, ApiError, setExpectedUser, type PublicUser } from './api';
import { AttemptQueue, type AttemptInput } from './attempts';
import { AuthDialog } from './AuthDialog';
import { ProgressSync } from './sync';
import { TelemetryQueue, type TelemetryEventName } from './telemetry';
import './account.css';

/**
 * loading: the server has not answered yet; off: this build has no accounts (the book works as
 * a guest's book); guest: nobody signed in; user: signed in.
 */
export type AccountStatus = 'loading' | 'off' | 'guest' | 'user';

export interface Account {
  status: AccountStatus;
  user: PublicUser | null;
  sync: ProgressSync;
  openAuth: () => void;
  signIn: (login: string, password: string) => Promise<void>;
  signUp: (login: string, displayName: string, password: string) => Promise<void>;
  signOut: () => Promise<boolean>;
  setUser: (user: PublicUser) => void;
  /** Sends the result of a firmware check; a guest's results stay in the browser only. */
  recordAttempt: (attempt: AttemptInput) => void;
  /** Records one learner action into the visit journal (a no-op when the browser declined). */
  track: (
    name: TelemetryEventName,
    fields?: { bookId?: string; pageId?: string; detail?: string },
  ) => void;
}

const AccountContext = createContext<Account | null>(null);
const SESSION_CHANGE_KEY = 'yosis.learn.v3.session-change';

function notifySessionChange() {
  localStore.setItem(SESSION_CHANGE_KEY, crypto.getRandomValues(new Uint32Array(4)).join('-'));
}

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error('useAccount works inside AccountProvider.');
  return account;
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const sync = useMemo(() => new ProgressSync(books.map((book) => book.id)), []);
  const [status, setStatus] = useState<AccountStatus>('loading');
  const [user, setUserState] = useState<PublicUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [attemptNotice, setAttemptNotice] = useState(false);
  const loggingOut = useRef(false);
  const userRef = useRef<PublicUser | null>(null);
  const sessionRead = useRef(0);
  const attemptOwner = user?.role === 'student' ? user.id : null;
  const attempts = useMemo(
    () => (attemptOwner ? new AttemptQueue(attemptOwner) : null),
    [attemptOwner],
  );
  // The visit journal lives in the tab and goes to the server best effort; the owner is named
  // in the header only for a signed-in learner.
  const telemetryQueue = useMemo(
    () =>
      new TelemetryQueue(async (batch, owner) => {
        await api.telemetryVisit(
          batch,
          userRef.current?.role === 'student' ? userRef.current.id : owner,
        );
      }),
    [],
  );
  useEffect(() => () => telemetryQueue.stop(), [telemetryQueue]);
  useEffect(() => {
    if (!attempts) return;
    attempts.start();
    window.addEventListener('online', attempts.flush);
    return () => {
      attempts.stop();
      window.removeEventListener('online', attempts.flush);
    };
  }, [attempts]);

  const adopt = useCallback(
    (next: PublicUser) => {
      const previous = userRef.current;
      userRef.current = next;
      setExpectedUser(next.id);
      setUserState(next);
      setStatus('user');
      setNotice('');
      setLogoutError('');
      // Only a student keeps progress on the server.
      if (next.id !== previous?.id || next.role !== previous?.role) {
        setAuthOpen(false);
        setAttemptNotice(false);
        if (next.role === 'student') void sync.start(next.id);
        else sync.detach();
      }
    },
    [sync],
  );

  const clearUser = useCallback(() => {
    sync.detach();
    userRef.current = null;
    setExpectedUser(null);
    setUserState(null);
    setStatus('guest');
    setAttemptNotice(false);
  }, [sync]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      const read = ++sessionRead.current;
      void api
        .me()
        .then(({ user: found }) => {
          if (!alive || read !== sessionRead.current) return;
          if (found) adopt(found);
          else clearUser();
        })
        .catch(() => {
          if (alive && read === sessionRead.current)
            setStatus((current) => (current === 'loading' ? 'off' : current));
        });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_CHANGE_KEY) refresh();
    };
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    refresh();
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', onRestore);
    return () => {
      alive = false;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', onRestore);
    };
  }, [adopt, clearUser]);

  // The server ended the login (two hours of silence, or another account in this browser).
  useEffect(() => {
    sync.onSignedOut = () => {
      clearUser();
      setNotice(
        t(
          'Вход закончился. Прогресс сохранён в этом браузере; войди снова, и он синхронизируется.',
        ),
      );
    };
    return () => {
      sync.onSignedOut = null;
    };
  }, [sync, clearUser]);

  // Leaving the page sends what is waiting.
  useEffect(() => {
    const leave = () => {
      if (document.visibilityState === 'hidden') void sync.flush(true);
    };
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', leave);
    };
  }, [sync]);

  const signIn = useCallback(
    async (login: string, password: string) => {
      const { user: next } = await api.login(login, password, telemetryQueue.visit);
      sessionRead.current++;
      adopt(next);
      notifySessionChange();
      setAuthOpen(false);
    },
    [adopt, telemetryQueue],
  );
  const signUp = useCallback(
    async (login: string, displayName: string, password: string) => {
      const { user: next } = await api.register(login, displayName, password, telemetryQueue.visit);
      sessionRead.current++;
      adopt(next);
      notifySessionChange();
      setAuthOpen(false);
    },
    [adopt, telemetryQueue],
  );
  const signOut = useCallback(async () => {
    if (loggingOut.current) return false;
    loggingOut.current = true;
    const previous = userRef.current;
    setLogoutError('');
    try {
      if (previous?.role === 'student') await sync.signOut(() => api.logout(previous.id));
      else await api.logout(previous?.id);
      sessionRead.current++;
      clearUser();
      // The signed-out tab starts a new guest journal: the previous one belongs to the account.
      telemetryQueue.restart();
      notifySessionChange();
      setNotice('');
      return true;
    } catch (error) {
      if (userRef.current && userRef.current.id !== previous?.id) return false;
      if (error instanceof ApiError && error.status === 401) {
        clearUser();
        setLogoutError(error.message);
        return true;
      }
      setLogoutError(t('Не удалось подтвердить выход. Попробуй ещё раз.'));
      return false;
    } finally {
      loggingOut.current = false;
    }
  }, [sync, clearUser, telemetryQueue]);
  const setUser = useCallback((next: PublicUser) => {
    if (userRef.current?.id !== next.id) return;
    sessionRead.current++;
    userRef.current = next;
    setUserState(next);
  }, []);
  const recordAttempt = useCallback(
    (attempt: AttemptInput) => {
      if (attempts?.add(attempt) === false) setAttemptNotice(true);
    },
    [attempts],
  );

  const track = useCallback<TelemetryQueue['add']>(
    (name, fields) => telemetryQueue.add(name, fields ?? {}),
    [telemetryQueue],
  );
  const account = useMemo<Account>(
    () => ({
      status,
      user,
      sync,
      openAuth: () => setAuthOpen(true),
      signIn,
      signUp,
      signOut,
      setUser,
      recordAttempt,
      track,
    }),
    [status, user, sync, signIn, signUp, signOut, setUser, recordAttempt, track],
  );
  return (
    <AccountContext.Provider value={account}>
      {children}
      {attemptNotice && (
        <div className="acct-notice" role="alert">
          <span>
            {t(
              'Не удалось сохранить попытку в браузере. Если закрыть страницу или выйти из аккаунта до отправки, попытка может пропасть.',
            )}
          </span>
          <button type="button" onClick={() => setAttemptNotice(false)}>
            {t('Закрыть')}
          </button>
        </div>
      )}
      {logoutError ? (
        <div className="acct-notice" role="alert">
          <span>{logoutError}</span>
        </div>
      ) : null}
      {notice ? (
        <div className="acct-notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setAuthOpen(true)}>
            {t('Войти')}
          </button>
          <button
            type="button"
            aria-label={t('Закрыть сообщение')}
            title={t('Закрыть')}
            onClick={() => setNotice('')}
          >
            ×
          </button>
        </div>
      ) : null}
      {authOpen ? (
        <AuthDialog onClose={() => setAuthOpen(false)} onSignIn={signIn} onSignUp={signUp} />
      ) : null}
    </AccountContext.Provider>
  );
}
