import { t, translateServerMessage } from '../../lib/i18n';
// The textbook's talk with the accounts server. Every call returns parsed JSON or throws an
// ApiError whose message is already in Russian and safe to show.
import type { WireProgress } from '../../../shared/learn-sync';
import type { TelemetryBatch, WireVisit } from '../../../shared/telemetry';
import { requestRaw } from '../../lib/api';

export interface PublicUser {
  id: string;
  role: 'teacher' | 'student';
  login: string;
  displayName: string;
  mustChangePassword: boolean;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The id of the account this page believes it works as; the server refuses a different one. */
let expectedUser = '';
export const setExpectedUser = (id: string | null) => {
  expectedUser = id ?? '';
};

export async function request<T>(
  method: string,
  url: string,
  body?: unknown,
  init: { keepalive?: boolean; userId?: string } = {},
): Promise<T> {
  const userId = init.userId ?? expectedUser;
  let response: Response;
  try {
    response = await requestRaw(url, {
      method,
      credentials: 'same-origin',
      keepalive: init.keepalive,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(userId ? { 'X-Yosis-User': userId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, t('Нет связи с сервером. Проверь интернет и попробуй ещё раз.'));
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || data === null)
    throw new ApiError(
      response.ok ? 0 : response.status,
      typeof data?.error === 'string'
        ? translateServerMessage(data.error)
        : t('Сервер ответил с ошибкой. Попробуй позже.'),
    );
  return data as T;
}

async function requireOk(reply: Promise<{ ok: true }>) {
  const data = await reply;
  if (data.ok !== true) throw new ApiError(0, t('Сервер ответил с ошибкой. Попробуй позже.'));
  return data;
}

export interface Attempt {
  outcome?: 'service-error' | 'compile-error';
  id?: string;
  at: number;
  receivedAt?: number;
  bookId: string;
  pageId: string;
  total: number;
  failed: number;
  solved: boolean;
  detail?: string;
  error?: string;
  code?: string;
}

export interface Stuck {
  bookId: string;
  pageId: string;
  fails: number;
  lastAt: number;
}

export interface StudentSummary extends PublicUser {
  createdAt: number;
  lastActiveAt: number | null;
  classId: string | null;
  note: string;
  done: Record<string, string[]>;
  skipped: Record<string, string[]>;
  answered?: Record<string, string[]>;
  attempts: { total: number; last7d: number; lastAt: number | null };
  stuck: Stuck | null;
}
export interface ClassInfo {
  id: string;
  name: string;
  createdAt: number;
  count: number;
}
export interface Overview {
  classes: ClassInfo[];
  students: StudentSummary[];
}
export interface StudentDetail {
  student: StudentSummary;
  books: WireProgress;
  attempts: Attempt[];
  medals?: string[];
  bestPoints?: number;
}
export interface CreatedStudent {
  id: string;
  displayName: string;
  login: string;
  password: string;
}

export interface AccessEntry {
  userId: string;
  at: number;
  kind: 'login' | 'register';
  login: string;
  ip: string;
  device: { browser: string; os: string; deviceType: string };
}

export const api = {
  // This read discovers the cookie's current owner, even if this tab last showed another user.
  me: () => request<{ user: PublicUser | null }>('GET', '/api/auth/me', undefined, { userId: '' }),
  login: (login: string, password: string, visit?: { sid: string; proof: string }) =>
    request<{ user: PublicUser }>('POST', '/api/auth/login', { login, password, visit }),
  register: (
    login: string,
    displayName: string,
    password: string,
    visit?: { sid: string; proof: string },
  ) =>
    request<{ user: PublicUser }>('POST', '/api/auth/register', {
      login,
      displayName,
      password,
      visit,
    }),
  logout: async (userId?: string) => {
    const reply = await request<{ ok: true }>('POST', '/api/auth/logout', {}, { userId });
    if (reply?.ok !== true)
      throw new ApiError(0, t('Не удалось подтвердить выход. Попробуй ещё раз.'));
  },
  rename: (displayName: string) =>
    request<{ user: PublicUser }>('PATCH', '/api/auth/profile', { displayName }),
  password: (current: string, password: string) =>
    request<{ user: PublicUser }>('POST', '/api/auth/password', { current, password }),
  progress: () => request<{ books: WireProgress }>('GET', '/api/learn-progress'),
  myAttempts: () =>
    request<{ attempts: Attempt[]; medals?: string[]; bestPoints?: number }>(
      'GET',
      '/api/learn-progress/attempts',
    ),
  rememberMedals: (medals: string[], points: number, userId?: string) =>
    request<{ medals: string[]; bestPoints: number }>(
      'POST',
      '/api/learn-progress/medals',
      { medals, points },
      { userId },
    ),
  sync: (books: WireProgress, keepalive = false, userId?: string) =>
    request<{ books: WireProgress }>(
      'POST',
      '/api/learn-progress/sync',
      { books },
      { keepalive, userId },
    ),
  attempt: (
    body: Omit<Attempt, 'at' | 'receivedAt' | 'solved'> & { at?: number },
    userId?: string,
  ) =>
    request<{ ok: true }>('POST', '/api/learn-progress/attempt', body, { userId }).then((data) => {
      if (data?.ok !== true) throw new ApiError(0, t('Сервер ответил с ошибкой. Попробуй позже.'));
      return data;
    }),
  overview: () => request<Overview>('GET', '/api/teacher/overview'),
  student: (id: string) => request<StudentDetail>('GET', `/api/teacher/students/${id}`),
  updateStudent: (
    id: string,
    changes: { displayName?: string; classId?: string | null; note?: string },
  ) => request<{ student: StudentSummary }>('PATCH', `/api/teacher/students/${id}`, changes),
  deleteStudent: (id: string) => requireOk(request('DELETE', `/api/teacher/students/${id}`)),
  resetPassword: (id: string) =>
    request<{ password: string; login: string; displayName: string }>(
      'POST',
      `/api/teacher/students/${id}/reset-password`,
      {},
    ),
  credit: (id: string, bookId: string, pageId: string, note: string) =>
    request<{ books: WireProgress }>('PUT', `/api/teacher/students/${id}/credit`, {
      bookId,
      pageId,
      note,
    }),
  bulk: (names: string, classId: string | null, requestId: string) =>
    request<{ created: CreatedStudent[]; skipped: { line: string; reason: string }[] }>(
      'POST',
      '/api/teacher/students/bulk',
      { names, classId, requestId },
    ),
  recoverBulk: (requestId: string) =>
    request<{ created: CreatedStudent[]; skipped: { line: string; reason: string }[] }>(
      'POST',
      '/api/teacher/students/bulk',
      { requestId },
    ),
  createClass: (name: string) =>
    request<{ classGroup: { id: string; name: string } }>('POST', '/api/teacher/classes', { name }),
  renameClass: (id: string, name: string) =>
    request<{ classGroup: { id: string; name: string } }>('PATCH', `/api/teacher/classes/${id}`, {
      name,
    }),
  deleteClass: (id: string) => requireOk(request('DELETE', `/api/teacher/classes/${id}`)),
  /** The learner's own journal: one batch per visit, best effort. */
  /** The learner's own journal: one batch per visit, best effort. */
  telemetryVisit: (batch: TelemetryBatch, userId: string | null) =>
    request<{ accepted: number }>('POST', '/api/telemetry/visit', batch, {
      userId: userId ?? undefined,
    }),
  telemetryVisits: (kind: 'guest' | 'user', query: { errors?: boolean; all?: boolean } = {}) =>
    request<{ visits: WireVisit[]; retentionDays: number }>(
      'GET',
      `/api/telemetry/visit?kind=${kind}${query.errors ? '&errors=1' : ''}${query.all ? '&all=1' : ''}`,
    ),
  telemetryVisitOne: (id: string) =>
    request<{ visit: WireVisit }>(`GET`, `/api/telemetry/visit/${id}`),
  accessHistory: (login?: string) =>
    request<{ entries: AccessEntry[] }>(
      'GET',
      '/api/telemetry/access-history' + (login ? `?login=${encodeURIComponent(login)}` : ''),
    ),
};
