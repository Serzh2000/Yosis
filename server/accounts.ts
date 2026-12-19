// Accounts of the textbook: students register themselves, a teacher sees the class.
//
// One JSON file holds everything (a class of a few dozen learners does not need a database).
// Passwords are kept only as a scrypt hash with a salt, sessions only as the sha256 of the
// token that lives in an HttpOnly cookie. There is no e-mail and no real name: a learner has a
// login and a display name of their own choosing.
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import { ATTEMPT_CODE_MAX, ATTEMPT_DETAIL_MAX, attemptText } from '../shared/learn-attempt';
import {
  cleanNote,
  emptyWireBook,
  ID_MAX,
  ID_PATTERN,
  mergeBook,
  sanitizeProgress,
  type WireProgress,
} from '../shared/learn-sync';
import {
  AttemptLimiter,
  findStuck,
  generatePassword,
  suggestLogin,
  type Attempt,
} from './accounts-util';
import { clientDevice } from './access-history';
import type { AccessHistory } from './access-history';
import type { TelemetryJournal } from './telemetry-sessions';
import { isVisitId, sanitizeBatch } from '../shared/telemetry';

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

/** Version of the file format; an older file is migrated quietly and a copy of it is kept. */
export const DATA_VERSION = 1;
/** A login lasts two hours after the last request. */
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const SESSION_SAVE_DELAY_MS = 60 * 1000;
const ACTIVE_TOUCH_MS = 60 * 1000;
// Не 'yosis_session': так называется cookie ключей доступа (server/api-security.ts), и в режиме
// с публичным адресом браузер присылал бы на /api обе, а разборщики брали бы первую.
export const SESSION_COOKIE = 'yosis_account';
export const EXPECTED_USER_HEADER = 'x-yosis-user';
const LOGIN = /^[A-Za-z0-9_.-]{3,32}$/;
const ATTEMPTS_KEPT = 60;
const ATTEMPTS_WITH_CODE = 15;
const NOTE_MAX = 400;

export class AccountError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ClassGroup {
  id: string;
  name: string;
  createdAt: number;
}
export interface User {
  id: string;
  role: 'teacher' | 'student';
  login: string;
  displayName: string;
  salt: string;
  hash: string;
  createdAt: number;
  lastActiveAt?: number;
  classId: string | null;
  /** The password was issued by the teacher: the learner is asked to change it. */
  mustChangePassword?: boolean;
  /** The teacher's note about the learner; the learner never sees it. */
  note?: string;
  books: WireProgress;
  attempts: Attempt[];
  /** Medals earned once; a medal never goes away. Worked out by the browser, remembered here. */
  medals?: string[];
  /** The most points of experience seen: the level never goes down, on any device. */
  bestPoints?: number;
}
interface Session {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}
interface BulkReceipt {
  key: string;
  payload: string;
  issued: { id: string; salt: string }[];
  deleted?: number;
  skipped: { line: string; reason: string }[];
}
interface Data {
  version: number;
  users: User[];
  sessions: Session[];
  classes: ClassGroup[];
  bulk?: BulkReceipt[];
}

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

// The request ID can regenerate temporary passwords without storing them.
const bulkPassword = (teacherId: string, requestId: string, id: string) =>
  crypto
    .createHmac('sha256', requestId)
    .update(teacherId + ':' + id)
    .digest('base64url')
    .replace(/[-_]/g, '')
    .slice(0, 12);

function bulkResult(data: Data, receipt: BulkReceipt, teacherId: string, requestId: string) {
  const skipped = [...receipt.skipped];
  for (let i = 0; i < (receipt.deleted ?? 0); i++)
    skipped.push({ line: '', reason: 'Ученик удалён.' });
  const created = receipt.issued.flatMap(({ id, salt }) => {
    const user = data.users.find((item) => item.id === id);
    if (user?.salt === salt && user.mustChangePassword)
      return [
        {
          id,
          displayName: user.displayName,
          login: user.login,
          password: bulkPassword(teacherId, requestId, id),
        },
      ];
    skipped.push({
      line: user?.displayName ?? '',
      reason: 'Временный пароль уже изменён или ученик удалён.',
    });
    return [];
  });
  return { created, skipped };
}

export async function hashPassword(
  password: string,
  salt = crypto.randomBytes(16).toString('hex'),
): Promise<{ salt: string; hash: string }> {
  return { salt, hash: (await scrypt(password, salt, 64)).toString('hex') };
}

export async function checkPassword(
  user: Pick<User, 'salt' | 'hash'>,
  password: string,
): Promise<boolean> {
  const candidate = Buffer.from((await hashPassword(password, user.salt)).hash, 'hex');
  const expected = Buffer.from(user.hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/* Validation: every message is for the learner, none says more than it must. */

export function validateLogin(raw: unknown): string {
  const login = typeof raw === 'string' ? raw.trim() : '';
  if (!LOGIN.test(login))
    throw new AccountError(
      400,
      'Логин: от 3 до 32 символов, латинские буквы, цифры, точка, дефис и подчёркивание.',
    );
  return login;
}
export function validatePassword(raw: unknown): string {
  const password = typeof raw === 'string' ? raw : '';
  if (password.length < 6 || password.length > 128)
    throw new AccountError(400, 'Пароль: от 6 до 128 символов.');
  return password;
}
export function validateDisplayName(raw: unknown): string {
  // eslint-disable-next-line no-control-regex
  const name = (typeof raw === 'string' ? raw : '').replace(/[\u0000-\u001f\u007f]/g, ' ');
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean.length < 2 || clean.length > 40)
    throw new AccountError(400, 'Имя: от 2 до 40 символов. Настоящее ФИО не нужно, подойдёт ник.');
  return clean;
}
export function validateClassName(raw: unknown): string {
  const name = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  if (name.length < 1 || name.length > 40)
    throw new AccountError(400, 'Название класса: от 1 до 40 символов.');
  return name;
}
const validId = (raw: unknown, what: string): string => {
  const id = typeof raw === 'string' ? raw : '';
  if (id.length > ID_MAX || !ID_PATTERN.test(id))
    throw new AccountError(400, `${what}: неверный адрес.`);
  return id;
};
const count = (raw: unknown, max: number): number => {
  const n = typeof raw === 'number' && Number.isInteger(raw) ? raw : 0;
  return Math.min(Math.max(n, 0), max);
};

/** Builds a clean attempt from a request body; throws when the page is unknown. */
const MEDAL_ID = /^[a-z0-9][a-z0-9:_-]{0,59}$/i;
const MEDALS_MAX = 100;
const POINTS_MAX = 1_000_000;
/** Medal ids as the browser names them: short, plain, no duplicates, not too many. */
export function cleanMedals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(raw.filter((id): id is string => typeof id === 'string' && MEDAL_ID.test(id))),
  ].slice(0, MEDALS_MAX);
}
export function cleanPoints(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.min(POINTS_MAX, Math.max(0, Math.floor(raw)))
    : 0;
}

export function sanitizeAttempt(raw: unknown, now = Date.now()): Attempt {
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const outcome =
    body.outcome === 'service-error' || body.outcome === 'compile-error' ? body.outcome : undefined;
  const total = outcome ? 0 : count(body.total, 1000);
  const failed = Math.min(count(body.failed, 1000), total);
  const at = body.at;
  const attempt: Attempt = {
    at: typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 && at <= now ? at : now,
    receivedAt: now,
    bookId: validId(body.bookId, 'Книга'),
    pageId: validId(body.pageId, 'Страница'),
    total,
    failed,
    solved: false,
    ...(outcome ? { outcome } : {}),
  };
  if (typeof body.id === 'string' && /^[a-f0-9]{32}$/.test(body.id)) attempt.id = body.id;
  const error = attemptText(body.error, ATTEMPT_DETAIL_MAX);
  const detail = attemptText(body.detail, ATTEMPT_DETAIL_MAX);
  const code = attemptText(body.code, ATTEMPT_CODE_MAX);
  if (error) attempt.error = error;
  if (detail) attempt.detail = detail;
  if (code) attempt.code = code;
  attempt.solved = !error && total > 0 && failed === 0;
  return attempt;
}

/**
 * Brings a file of any version to the current one: missing fields are filled in, known ones are
 * kept, and records that are not accounts (no id, login or hash) are dropped.
 */
export function migrateData(raw: unknown): Data {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  const classes = list<ClassGroup>(source.classes).filter(
    (item) => item && typeof item.id === 'string' && typeof item.name === 'string',
  );
  const classIds = new Set(classes.map((item) => item.id));
  const users = list<Partial<User>>(source.users)
    .filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.login === 'string' &&
        typeof item.hash === 'string' &&
        typeof item.salt === 'string',
    )
    .map((item): User => {
      const user = item as User;
      user.role = user.role === 'teacher' ? 'teacher' : 'student';
      user.displayName =
        typeof user.displayName === 'string' && user.displayName ? user.displayName : user.login;
      user.createdAt = Number.isFinite(user.createdAt) ? user.createdAt : Date.now();
      user.classId = user.classId && classIds.has(user.classId) ? user.classId : null;
      user.books = sanitizeProgress(user.books);
      user.attempts = Array.isArray(user.attempts) ? user.attempts.slice(-ATTEMPTS_KEPT) : [];
      user.medals = cleanMedals(user.medals);
      user.bestPoints = cleanPoints(user.bestPoints);
      return user;
    });
  const sessions = list<Session>(source.sessions).filter(
    (item) =>
      item &&
      typeof item.tokenHash === 'string' &&
      typeof item.userId === 'string' &&
      Number.isFinite(item.expiresAt),
  );
  const userIds = new Set(users.map((user) => user.id));
  const bulk = list<BulkReceipt>(source.bulk)
    .filter(
      (item) =>
        item &&
        typeof item.key === 'string' &&
        typeof item.payload === 'string' &&
        Array.isArray(item.issued) &&
        Array.isArray(item.skipped),
    )
    .map((receipt) => {
      const issued = receipt.issued
        .filter((entry) => entry && userIds.has(entry.id) && typeof entry.salt === 'string')
        .map(({ id, salt }) => ({ id, salt }));
      return {
        ...receipt,
        issued,
        deleted: count(receipt.deleted, 100) + receipt.issued.length - issued.length,
      };
    });
  return { version: DATA_VERSION, users, sessions, classes, ...(bulk.length ? { bulk } : {}) };
}

export class AccountStore {
  private data: Data = { version: DATA_VERSION, users: [], sessions: [], classes: [] };
  private writing: Promise<void> = Promise.resolve();
  private touchTimer: NodeJS.Timeout | null = null;

  /** `file` is null for a store that lives in memory only (tests). */
  constructor(private file: string | null) {
    if (!file || !existsSync(file)) return;
    let content: string;
    try {
      content = readFileSync(file, 'utf8');
      const raw = JSON.parse(content) as { version?: unknown };
      this.data = migrateData(raw);
      // A file of another version: keep a copy before the first write in the new format.
      if (raw?.version !== DATA_VERSION) {
        const backup = `${file}.v${String(raw?.version ?? 0)}.bak`;
        if (!existsSync(backup)) writeFileSync(backup, content, { mode: 0o600 });
      }
    } catch (error) {
      throw new Error(`Не удалось прочитать файл аккаунтов ${file}: ${(error as Error).message}`, {
        cause: error,
      });
    }
    // A session never outlives the present time limit.
    const limit = Date.now() + SESSION_TTL_MS;
    for (const session of this.data.sessions)
      session.expiresAt = Math.min(session.expiresAt, limit);
  }

  private change<T>(apply: (draft: Data) => T | Promise<T>): Promise<T> {
    const operation = this.writing
      .catch(() => {})
      .then(async () => {
        const draft = structuredClone(this.data);
        const result = await apply(draft);
        if (this.file) {
          await mkdir(path.dirname(this.file), { recursive: true });
          const temp = `${this.file}.${process.pid}.tmp`;
          await writeFile(temp, JSON.stringify(draft), { mode: 0o600 });
          await rename(temp, this.file);
        }
        // Keep request references valid and retain activity recorded during the write.
        const sessions = new Map(this.data.sessions.map((item) => [item.tokenHash, item]));
        for (const session of draft.sessions)
          session.expiresAt = Math.max(
            session.expiresAt,
            sessions.get(session.tokenHash)?.expiresAt ?? 0,
          );
        const users = new Map(this.data.users.map((user) => [user.id, user]));
        draft.users = draft.users.map((next) => {
          const user = users.get(next.id);
          if (!user) return next;
          if ((user.lastActiveAt ?? 0) > (next.lastActiveAt ?? 0))
            next.lastActiveAt = user.lastActiveAt;
          if (!next.mustChangePassword) delete user.mustChangePassword;
          if (next.note === undefined) delete user.note;
          return Object.assign(user, next);
        });
        const classes = new Map(this.data.classes.map((group) => [group.id, group]));
        draft.classes = draft.classes.map((next) =>
          Object.assign(classes.get(next.id) ?? next, next),
        );
        this.data = draft;
        return result;
      });
    this.writing = operation.then(() => {});
    void this.writing.catch(() => {});
    return operation;
  }

  /** Resolves when everything queued so far is on disk. */
  flush(): Promise<void> {
    if (this.touchTimer) {
      clearTimeout(this.touchTimer);
      this.touchTimer = null;
      return this.change(() => {});
    }
    return this.writing;
  }

  private draftUser(draft: Data, id: string): User {
    const user = draft.users.find((item) => item.id === id);
    if (!user) throw new AccountError(404, 'Ученик не найден.');
    return user;
  }

  get classes(): readonly ClassGroup[] {
    return this.data.classes;
  }
  findClass(id: unknown): ClassGroup | undefined {
    return this.data.classes.find((item) => item.id === id);
  }
  findByLogin(login: string): User | undefined {
    const wanted = login.toLowerCase();
    return this.data.users.find((user) => user.login.toLowerCase() === wanted);
  }
  findById(id: string): User | undefined {
    return this.data.users.find((user) => user.id === id);
  }
  hasTeacher(): boolean {
    return this.data.users.some((user) => user.role === 'teacher');
  }
  list(role: User['role']): User[] {
    return this.data.users.filter((user) => user.role === role);
  }

  async createClass(name: string): Promise<ClassGroup> {
    return this.change((draft) => {
      if (draft.classes.some((item) => item.name.toLowerCase() === name.toLowerCase()))
        throw new AccountError(409, 'Класс с таким названием уже есть.');
      const group = { id: crypto.randomUUID(), name, createdAt: Date.now() };
      draft.classes.push(group);
      return group;
    });
  }
  async renameClass(group: ClassGroup, name: string): Promise<void> {
    await this.change((draft) => {
      if (
        draft.classes.some(
          (item) => item.id !== group.id && item.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new AccountError(409, 'Класс с таким названием уже есть.');
      const current = draft.classes.find((item) => item.id === group.id);
      if (!current) throw new AccountError(404, 'Класс не найден.');
      current.name = name;
    });
  }
  /** Learners stay, without a class. */
  async deleteClass(group: ClassGroup): Promise<void> {
    await this.change((draft) => {
      draft.classes = draft.classes.filter((item) => item.id !== group.id);
      for (const user of draft.users) if (user.classId === group.id) user.classId = null;
    });
  }

  async createUser(
    role: User['role'],
    displayName: string,
    login: string,
    password: string,
    extra: { classId?: string | null; mustChangePassword?: boolean } = {},
  ): Promise<User> {
    if (this.findByLogin(login)) throw new AccountError(409, 'Такой логин уже занят.');
    const user: User = {
      id: crypto.randomUUID(),
      role,
      login,
      displayName,
      ...(await hashPassword(password)),
      createdAt: Date.now(),
      classId: extra.classId ?? null,
      books: {},
      attempts: [],
    };
    if (extra.mustChangePassword) user.mustChangePassword = true;
    return this.change((draft) => {
      if (draft.users.some((item) => item.login.toLowerCase() === login.toLowerCase()))
        throw new AccountError(409, 'Такой логин уже занят.');
      if (user.classId && !draft.classes.some((group) => group.id === user.classId))
        throw new AccountError(400, 'Такого класса нет.');
      draft.users.push(user);
      return user;
    });
  }

  addStudents(teacherId: string, requestId: string, lines: string[], classId: string | null) {
    const key = sha256(teacherId + ':' + requestId);
    const payload = sha256(JSON.stringify([lines, classId]));
    return this.change(async (draft) => {
      const receipts = (draft.bulk ??= []);
      let receipt = receipts.find((item) => item.key === key);
      if (receipt && receipt.payload !== payload)
        throw new AccountError(409, 'Этот запрос уже использован для другого списка учеников.');
      if (!receipt) {
        if (classId && !draft.classes.some((group) => group.id === classId))
          throw new AccountError(400, 'Такого класса нет.');
        receipt = { key, payload, issued: [], skipped: [] };
        const taken = new Set(draft.users.map((user) => user.login.toLowerCase()));
        for (const line of lines) {
          let displayName: string;
          try {
            displayName = validateDisplayName(line);
          } catch (error) {
            if (!(error instanceof AccountError)) throw error;
            receipt.skipped.push({ line: line.slice(0, 60), reason: error.message });
            continue;
          }
          const id = crypto.randomUUID();
          const login = suggestLogin(displayName, (candidate) => taken.has(candidate));
          const { salt, hash } = await hashPassword(bulkPassword(teacherId, requestId, id));
          draft.users.push({
            id,
            displayName,
            login,
            salt,
            hash,
            role: 'student',
            classId,
            createdAt: Date.now(),
            mustChangePassword: true,
            books: {},
            attempts: [],
          });
          taken.add(login);
          receipt.issued.push({ id, salt });
        }
        receipts.push(receipt);
      }
      return bulkResult(draft, receipt, teacherId, requestId);
    });
  }

  async recoverStudents(teacherId: string, requestId: string) {
    await this.writing.catch(() => {});
    const key = sha256(teacherId + ':' + requestId);
    const receipt = this.data.bulk?.find((item) => item.key === key);
    if (!receipt) throw new AccountError(404, 'Выдача паролей не найдена.');
    return bulkResult(this.data, receipt, teacherId, requestId);
  }

  async setPassword(user: User, password: string, temporary: boolean, expectedHash?: string) {
    const credentials = await hashPassword(password);
    return this.change((draft) => {
      this.resetCredentials(draft, user, credentials, temporary, expectedHash);
      return credentials.hash;
    });
  }

  async changePassword(user: User, password: string, expectedHash: string): Promise<string> {
    const credentials = await hashPassword(password);
    return this.change((draft) => {
      const next = this.resetCredentials(draft, user, credentials, false, expectedHash);
      return this.addSession(draft, next);
    });
  }

  private resetCredentials(
    draft: Data,
    user: User,
    credentials: Pick<User, 'salt' | 'hash'>,
    temporary: boolean,
    expectedHash?: string,
  ) {
    const next = this.draftUser(draft, user.id);
    if (expectedHash !== undefined && next.hash !== expectedHash)
      throw new AccountError(403, 'Текущий пароль неверный.');
    Object.assign(next, credentials);
    if (temporary) next.mustChangePassword = true;
    else delete next.mustChangePassword;
    draft.sessions = draft.sessions.filter((session) => session.userId !== user.id);
    return next;
  }

  async update(
    user: User,
    changes: { displayName?: string; classId?: string | null; note?: string },
  ): Promise<void> {
    await this.change((draft) => {
      const next = this.draftUser(draft, user.id);
      if (changes.displayName !== undefined) next.displayName = changes.displayName;
      if (changes.classId !== undefined) {
        if (changes.classId && !draft.classes.some((group) => group.id === changes.classId))
          throw new AccountError(400, 'Такого класса нет.');
        next.classId = changes.classId;
      }
      if (changes.note !== undefined) {
        if (changes.note) next.note = changes.note;
        else delete next.note;
      }
    });
  }

  async deleteUser(user: User): Promise<void> {
    await this.change((draft) => {
      draft.users = draft.users.filter((item) => item.id !== user.id);
      draft.sessions = draft.sessions.filter((session) => session.userId !== user.id);
      for (const receipt of draft.bulk ?? []) {
        const issued = receipt.issued.filter((entry) => entry.id !== user.id);
        if (issued.length === receipt.issued.length) continue;
        receipt.deleted = (receipt.deleted ?? 0) + receipt.issued.length - issued.length;
        receipt.issued = issued;
      }
    });
  }

  async startSession(user: User, expectedHash = user.hash): Promise<string> {
    return this.change((draft) => {
      const next = draft.users.find((item) => item.id === user.id);
      if (!next || next.hash !== expectedHash)
        throw new AccountError(401, 'Неверный логин или пароль.');
      return this.addSession(draft, next);
    });
  }

  private addSession(draft: Data, user: User) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    draft.sessions = draft.sessions.filter((session) => session.expiresAt > now);
    draft.sessions.push({
      tokenHash: sha256(token),
      userId: user.id,
      expiresAt: now + SESSION_TTL_MS,
    });
    user.lastActiveAt = now;
    return token;
  }

  async endSession(token: string): Promise<void> {
    const hash = sha256(token);
    if (!this.data.sessions.some((session) => session.tokenHash === hash)) return;
    await this.change((draft) => {
      draft.sessions = draft.sessions.filter((session) => session.tokenHash !== hash);
    });
  }

  /** The user of a token. A live session is extended to two hours from this request. */
  userForToken(
    token: string | undefined,
    now = Date.now(),
    expectedUser?: string,
  ): User | undefined {
    if (!token) return undefined;
    const hash = sha256(token);
    const session = this.data.sessions.find((item) => item.tokenHash === hash);
    if (!session) return undefined;
    if (session.expiresAt <= now) return undefined;
    const user = this.findById(session.userId);
    if (!user) return undefined;
    if (expectedUser !== undefined && expectedUser !== user.id)
      throw new AccountError(401, 'В этом браузере вошёл другой пользователь. Войдите заново.');
    session.expiresAt = now + SESSION_TTL_MS;
    if (now - (user.lastActiveAt ?? 0) > ACTIVE_TOUCH_MS) user.lastActiveAt = now;
    this.scheduleSave();
    return user;
  }

  /** Extensions of a session reach the disk at most once a minute. */
  private scheduleSave(): void {
    if (this.touchTimer || !this.file) return;
    this.touchTimer = setTimeout(() => {
      this.touchTimer = null;
      void this.change(() => {}).catch((error: unknown) => {
        console.error('[accounts] не удалось сохранить файл аккаунтов', error);
      });
    }, SESSION_SAVE_DELAY_MS);
    this.touchTimer.unref?.();
  }

  /** Merges the learner's copy into the stored one and returns everything stored. */
  async syncProgress(user: User, incoming: unknown): Promise<WireProgress> {
    return this.change((draft) => {
      const next = this.draftUser(draft, user.id);
      for (const [bookId, book] of Object.entries(sanitizeProgress(incoming))) {
        const stored = next.books[bookId] ?? emptyWireBook();
        for (const [id, item] of Object.entries(book.done)) {
          if (stored.done[id]?.by === 'teacher') delete book.done[id];
          else book.done[id] = { at: item.at, by: 'student' };
        }
        next.books[bookId] = mergeBook(stored, book);
      }
      return next.books;
    });
  }

  async addAttempt(user: User, attempt: Attempt): Promise<void> {
    await this.change((draft) => {
      const next = this.draftUser(draft, user.id);
      if (attempt.id && next.attempts.some((item) => item.id === attempt.id)) return;
      next.attempts.push(attempt);
      next.attempts.sort(
        (a, b) =>
          a.at - b.at ||
          (a.receivedAt ?? a.at) - (b.receivedAt ?? b.at) ||
          (a.id ?? '').localeCompare(b.id ?? ''),
      );
      if (next.attempts.length > ATTEMPTS_KEPT)
        next.attempts.splice(0, next.attempts.length - ATTEMPTS_KEPT);
      for (const old of next.attempts.slice(0, -ATTEMPTS_WITH_CODE)) delete old.code;
      next.lastActiveAt = Math.max(next.lastActiveAt ?? 0, attempt.receivedAt ?? attempt.at);
    });
  }

  /** Medals and points only ever grow: what the browser sends is added to what is stored. */
  async rememberMedals(user: User, medals: unknown, points: unknown): Promise<void> {
    const add = cleanMedals(medals);
    const best = cleanPoints(points);
    await this.change((draft) => {
      const next = this.draftUser(draft, user.id);
      const have = new Set(next.medals ?? []);
      if (add.every((id) => have.has(id)) && best <= (next.bestPoints ?? 0)) return;
      next.medals = cleanMedals([...(next.medals ?? []), ...add]);
      next.bestPoints = Math.max(next.bestPoints ?? 0, best);
    });
  }

  /** The teacher credits a page, with a comment. A page already done keeps its time. */
  async credit(user: User, bookId: string, pageId: string, note: string): Promise<void> {
    await this.change((draft) => {
      const next = this.draftUser(draft, user.id);
      const book = (next.books[bookId] ??= emptyWireBook());
      const entry: { at: number; by: 'teacher'; note?: string } = {
        at: book.done[pageId]?.at ?? Date.now(),
        by: 'teacher',
      };
      if (note) entry.note = note;
      book.done[pageId] = entry;
      delete book.skipped[pageId];
    });
  }
}

export const publicUser = (user: User) => ({
  id: user.id,
  role: user.role,
  login: user.login,
  displayName: user.displayName,
  mustChangePassword: user.mustChangePassword === true,
});

/** The first teacher: from the environment, else a random password shown once in the log. */
export async function ensureTeacher(
  store: AccountStore,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const login = env.YOSIS_TEACHER_LOGIN?.trim();
  const password = env.YOSIS_TEACHER_PASSWORD;
  if (login && password) {
    const existing = store.findByLogin(login);
    if (existing && existing.role !== 'teacher') throw new Error('Логин учителя занят учеником.');
    if (!existing)
      await store.createUser(
        'teacher',
        env.YOSIS_TEACHER_NAME?.trim() || 'Учитель',
        validateLogin(login),
        validatePassword(password),
      );
    return;
  }
  if (store.hasTeacher()) return;
  const generated = generatePassword(14);
  await store.createUser('teacher', 'Учитель', 'teacher', generated);
  console.warn(
    `[accounts] Создан учитель: логин "teacher", пароль "${generated}". Он показан один раз: ` +
      'смените его в кабинете или задайте YOSIS_TEACHER_LOGIN и YOSIS_TEACHER_PASSWORD.',
  );
}

export function resolveAccountsFile(
  workspace: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env.YOSIS_ACCOUNTS_FILE
    ? path.resolve(env.YOSIS_ACCOUNTS_FILE)
    : path.join(workspace, '.accounts', 'accounts.json');
}

/* HTTP */

function readCookie(req: express.Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/${token ? '' : '; Max-Age=0'}${secure ? '; Secure' : ''}`,
  );
}

type Handler = (req: express.Request, res: express.Response) => Promise<void> | void;
const wrap =
  (handler: Handler): express.RequestHandler =>
  async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof AccountError) res.status(error.status).json({ error: error.message });
      else {
        console.error('[accounts]', error);
        res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
      }
    }
  };

const DAY = 24 * 60 * 60 * 1000;

function studentSummary(user: User, now: number) {
  const done: Record<string, string[]> = {};
  const skipped: Record<string, string[]> = {};
  const answered: Record<string, string[]> = {};
  for (const [bookId, book] of Object.entries(user.books)) {
    done[bookId] = Object.keys(book.done);
    skipped[bookId] = Object.keys(book.skipped);
    answered[bookId] = Object.keys(book.quiz);
  }
  const stuck = findStuck(
    user.attempts,
    (bookId, pageId) => Boolean(user.books[bookId]?.done[pageId]),
    now,
  );
  return {
    ...publicUser(user),
    createdAt: user.createdAt,
    lastActiveAt: user.lastActiveAt ?? null,
    classId: user.classId,
    note: user.note ?? '',
    done,
    skipped,
    answered,
    attempts: {
      total: user.attempts.length,
      last7d: user.attempts.filter((item) => now - item.at <= 7 * DAY).length,
      lastAt: user.attempts.length ? Math.max(...user.attempts.map((attempt) => attempt.at)) : null,
    },
    stuck,
  };
}

export interface AccountRouterOptions {
  limiter?: AttemptLimiter;
  /** Journals of learner actions; without them the telemetry routes answer 503. */
  telemetry?: TelemetryJournal;
  accessHistory?: AccessHistory;
  /** The address of the learner behind a trusted proxy, for the journals. */
  clientIp?: (req: express.Request) => string;
}

/** Routes of accounts, progress and the teacher's cabinet. Mount at `/api`. */
export function createAccountsRouter(
  store: AccountStore,
  options: AccountRouterOptions = {},
): express.Router {
  const router = express.Router();
  const limiter = options.limiter ?? new AttemptLimiter(30, 15 * 60 * 1000);
  const writeLimiter = new AttemptLimiter(240, 60 * 1000);
  const telemetry = options.telemetry;
  const accessHistory = options.accessHistory;
  const telemetryLimiter = new AttemptLimiter(600, 60 * 1000);
  const paths = ['/auth', '/learn-progress', '/teacher', '/telemetry'];

  // Small bodies: only progress may be large, and even that is bounded.
  router.use('/learn-progress/sync', express.json({ limit: '256kb', strict: true }));
  router.use(paths, express.json({ limit: '32kb', strict: true }));

  // Only authentication changes the cookie. Activity extends the session on the server.
  const expectedUser = (req: express.Request) => {
    const expected = req.headers[EXPECTED_USER_HEADER];
    return typeof expected === 'string' && expected ? expected : undefined;
  };
  // One cookie per browser: a stale tab's expected identity is checked before any activity.
  const currentUser = (req: express.Request) =>
    store.userForToken(readCookie(req, SESSION_COOKIE), undefined, expectedUser(req));
  const requireUser = (req: express.Request): User => {
    const user = currentUser(req);
    if (!user) throw new AccountError(401, 'Нужно войти в аккаунт.');
    return user;
  };
  const requireTeacher = (req: express.Request): User => {
    const user = requireUser(req);
    if (user.role !== 'teacher') throw new AccountError(403, 'Доступно только учителю.');
    return user;
  };
  const requireStudent = (req: express.Request): User => {
    const user = requireUser(req);
    if (user.role !== 'student') throw new AccountError(403, 'Прогресс ведётся только у учеников.');
    return user;
  };
  const studentFromParams = (req: express.Request): User => {
    const student = store.findById(String(req.params.id));
    if (!student || student.role !== 'student') throw new AccountError(404, 'Ученик не найден.');
    return student;
  };
  const body = (req: express.Request): Record<string, unknown> =>
    typeof req.body === 'object' && req.body !== null ? req.body : {};

  const ipKey = (req: express.Request) => `ip:${req.ip ?? 'unknown'}`;
  const guard = (keys: string[]) => {
    const wait = Math.max(...keys.map((key) => limiter.retryAfter(key)));
    if (wait > 0) throw new AccountError(429, 'Слишком много попыток. Подождите несколько минут.');
  };

  const clientIp = options.clientIp ?? ((req: express.Request) => req.ip ?? '');
  const sourceHost = (req: express.Request) => {
    const site = req.headers.referer ?? req.headers.origin;
    return typeof site === 'string' ? (site.match(/^https?:\/\/([^/]+)/)?.[1] ?? '') : '';
  };
  const deviceOf = (req: express.Request, input: Record<string, unknown>) =>
    clientDevice(
      String(req.headers['user-agent'] ?? ''),
      String(input.deviceType ?? ''),
      input.automation === true,
    );
  /** After a successful sign-in: the login goes to history, a proven guest visit goes to the account. */
  const afterSignIn = (req: express.Request, user: User, kind: 'login' | 'register') => {
    const input = body(req);
    void accessHistory
      ?.add({
        userId: user.id,
        kind,
        login: user.login,
        ip: clientIp(req),
        device: deviceOf(req, input),
      })
      .catch(() => {});
    const visit = input.visit as { sid?: unknown; proof?: unknown } | undefined;
    if (telemetry && visit && isVisitId(visit.sid) && isVisitId(visit.proof))
      void telemetry.link(user.id, visit.sid, visit.proof).catch(() => {});
  };

  const fakeUser = { salt: 'x'.repeat(32), hash: 'y'.repeat(128) };

  router.post(
    '/auth/register',
    wrap(async (req, res) => {
      const input = body(req);
      const keys = [`reg:${ipKey(req)}`];
      guard(keys);
      // Registration counts every try: it is the way to fill the file with accounts.
      keys.forEach((key) => limiter.hit(key));
      const displayName = validateDisplayName(input.displayName);
      const login = validateLogin(input.login);
      const password = validatePassword(input.password);
      const user = await store.createUser('student', displayName, login, password);
      setSessionCookie(req, res, await store.startSession(user));
      afterSignIn(req, user, 'register');
      res.status(201).json({ user: publicUser(user) });
    }),
  );

  router.post(
    '/auth/login',
    wrap(async (req, res) => {
      const input = body(req);
      const login =
        typeof input.login === 'string' ? input.login.trim().toLowerCase().slice(0, 64) : '';
      const keys = [ipKey(req), `login:${login}`];
      guard(keys);
      const user = store.findByLogin(login);
      const password = typeof input.password === 'string' ? input.password.slice(0, 128) : '';
      // A missing account costs the same time as a wrong password.
      const credentials = user ? { salt: user.salt, hash: user.hash } : fakeUser;
      const ok = await checkPassword(credentials, password);
      if (!user || !ok) {
        // Only failures count: a class that signs in together from one address is not a flood.
        keys.forEach((key) => limiter.hit(key));
        throw new AccountError(401, 'Неверный логин или пароль.');
      }
      setSessionCookie(req, res, await store.startSession(user, credentials.hash));
      afterSignIn(req, user, 'login');
      res.json({ user: publicUser(user) });
    }),
  );

  router.post(
    '/auth/logout',
    wrap(async (req, res) => {
      const token = readCookie(req, SESSION_COOKIE);
      store.userForToken(token, undefined, expectedUser(req) ?? '');
      if (token) await store.endSession(token);
      setSessionCookie(req, res, '');
      res.json({ ok: true });
    }),
  );

  router.get(
    '/auth/me',
    wrap((req, res) => {
      const user = currentUser(req);
      res.json({ user: user ? publicUser(user) : null });
    }),
  );

  router.patch(
    '/auth/profile',
    wrap(async (req, res) => {
      const user = requireUser(req);
      await store.update(user, { displayName: validateDisplayName(body(req).displayName) });
      res.json({ user: publicUser(user) });
    }),
  );

  router.post(
    '/auth/password',
    wrap(async (req, res) => {
      const user = requireUser(req);
      const input = body(req);
      const keys = [`pw:${user.id}`];
      guard(keys);
      const current = typeof input.current === 'string' ? input.current.slice(0, 128) : '';
      const credentials = { salt: user.salt, hash: user.hash };
      if (!(await checkPassword(credentials, current))) {
        keys.forEach((key) => limiter.hit(key));
        throw new AccountError(403, 'Текущий пароль неверный.');
      }
      const token = await store.changePassword(
        user,
        validatePassword(input.password),
        credentials.hash,
      );
      setSessionCookie(req, res, token);
      res.json({ user: publicUser(user) });
    }),
  );

  /* Progress of the learner */

  router.get(
    '/learn-progress',
    wrap((req, res) => {
      res.json({ books: requireStudent(req).books });
    }),
  );

  // The learner's own checks, newest first, for the cabinet: history, streak and medals.
  router.get(
    '/learn-progress/attempts',
    wrap((req, res) => {
      const user = requireStudent(req);
      res.json({
        attempts: [...user.attempts].sort((x, y) => y.at - x.at),
        medals: user.medals ?? [],
        bestPoints: user.bestPoints ?? 0,
      });
    }),
  );

  // Merge in both directions: what the browser knows goes in, everything stored comes back.
  router.post(
    '/learn-progress/sync',
    wrap(async (req, res) => {
      const user = requireStudent(req);
      if (writeLimiter.blocked(`w:${user.id}`)) throw new AccountError(429, 'Слишком часто.');
      writeLimiter.hit(`w:${user.id}`);
      const books = await store.syncProgress(user, body(req).books);
      res.json({ books });
    }),
  );

  router.post(
    '/learn-progress/attempt',
    wrap(async (req, res) => {
      const user = requireStudent(req);
      if (writeLimiter.blocked(`w:${user.id}`)) throw new AccountError(429, 'Слишком часто.');
      writeLimiter.hit(`w:${user.id}`);
      await store.addAttempt(user, sanitizeAttempt(req.body));
      res.status(201).json({ ok: true });
    }),
  );

  router.post(
    '/learn-progress/medals',
    wrap(async (req, res) => {
      const user = requireStudent(req);
      if (writeLimiter.blocked(`w:${user.id}`)) throw new AccountError(429, 'Слишком часто.');
      writeLimiter.hit(`w:${user.id}`);
      const input = body(req);
      await store.rememberMedals(user, input.medals, input.points);
      const stored = store.findById(user.id) ?? user;
      res.json({ medals: stored.medals ?? [], bestPoints: stored.bestPoints ?? 0 });
    }),
  );

  /* The teacher's cabinet */

  router.get(
    '/teacher/overview',
    wrap((req, res) => {
      requireTeacher(req);
      const now = Date.now();
      const students = store.list('student');
      res.json({
        classes: store.classes.map((group) => ({
          ...group,
          count: students.filter((student) => student.classId === group.id).length,
        })),
        students: students
          .map((student) => studentSummary(student, now))
          .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru')),
      });
    }),
  );

  router.post(
    '/teacher/classes',
    wrap(async (req, res) => {
      requireTeacher(req);
      res
        .status(201)
        .json({ classGroup: await store.createClass(validateClassName(body(req).name)) });
    }),
  );
  const classFromParams = (req: express.Request) => {
    const group = store.findClass(String(req.params.id));
    if (!group) throw new AccountError(404, 'Класс не найден.');
    return group;
  };
  router.patch(
    '/teacher/classes/:id',
    wrap(async (req, res) => {
      requireTeacher(req);
      const group = classFromParams(req);
      await store.renameClass(group, validateClassName(body(req).name));
      res.json({ classGroup: group });
    }),
  );
  router.delete(
    '/teacher/classes/:id',
    wrap(async (req, res) => {
      requireTeacher(req);
      await store.deleteClass(classFromParams(req));
      res.json({ ok: true });
    }),
  );

  const classIdOf = (raw: unknown): string | null => {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string' || !store.findClass(raw))
      throw new AccountError(400, 'Такого класса нет.');
    return raw;
  };

  // A list of learners at once: one display name per line; logins and temporary passwords are made here.
  router.post(
    '/teacher/students/bulk',
    wrap(async (req, res) => {
      const teacher = requireTeacher(req);
      const input = body(req);
      const requestId = input.requestId;
      if (typeof requestId !== 'string' || !/^[0-9a-f]{32}$/.test(requestId))
        throw new AccountError(400, 'Неверный идентификатор запроса.');
      if (input.names === undefined) {
        res.json(await store.recoverStudents(teacher.id, requestId));
        return;
      }
      const lines = (typeof input.names === 'string' ? input.names : '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (!lines.length) throw new AccountError(400, 'Впишите хотя бы одно имя.');
      if (lines.length > 100)
        throw new AccountError(400, 'За один раз можно добавить до 100 учеников.');
      if (input.classId != null && typeof input.classId !== 'string')
        throw new AccountError(400, 'Такого класса нет.');
      const classId = input.classId || null;
      res.status(201).json(await store.addStudents(teacher.id, requestId, lines, classId));
    }),
  );

  router.get(
    '/teacher/students/:id',
    wrap((req, res) => {
      requireTeacher(req);
      const student = studentFromParams(req);
      res.json({
        student: studentSummary(student, Date.now()),
        books: student.books,
        attempts: [...student.attempts].reverse().sort((a, b) => b.at - a.at),
        medals: student.medals ?? [],
        bestPoints: student.bestPoints ?? 0,
      });
    }),
  );

  router.patch(
    '/teacher/students/:id',
    wrap(async (req, res) => {
      requireTeacher(req);
      const student = studentFromParams(req);
      const input = body(req);
      await store.update(student, {
        ...(input.displayName !== undefined
          ? { displayName: validateDisplayName(input.displayName) }
          : {}),
        ...(input.classId !== undefined ? { classId: classIdOf(input.classId) } : {}),
        ...(input.note !== undefined
          ? { note: (typeof input.note === 'string' ? input.note : '').trim().slice(0, NOTE_MAX) }
          : {}),
      });
      res.json({ student: studentSummary(student, Date.now()) });
    }),
  );

  router.delete(
    '/teacher/students/:id',
    wrap(async (req, res) => {
      requireTeacher(req);
      const student = studentFromParams(req);
      await store.deleteUser(student);
      // The journals of a deleted learner are personal data: they go with the account.
      await options.telemetry?.forgetUser(student.id).catch(() => {});
      await options.accessHistory?.forgetUser(student.id).catch(() => {});
      res.json({ ok: true });
    }),
  );

  router.post(
    '/teacher/students/:id/reset-password',
    wrap(async (req, res) => {
      requireTeacher(req);
      const student = studentFromParams(req);
      const password = generatePassword();
      await store.setPassword(student, password, true);
      res.json({ password, login: student.login, displayName: student.displayName });
    }),
  );

  // Manual credit with a comment. It can only be added: the learner's own copy would bring a removed page back.
  router.put(
    '/teacher/students/:id/credit',
    wrap(async (req, res) => {
      requireTeacher(req);
      const student = studentFromParams(req);
      const input = body(req);
      await store.credit(
        student,
        validId(input.bookId, 'Книга'),
        validId(input.pageId, 'Страница'),
        cleanNote(input.note),
      );
      res.json({ books: student.books });
    }),
  );

  /* Journals of actions: the visit of every tab, and the log of sign-ins */

  if (telemetry) {
    router.use('/telemetry', express.json({ limit: '64kb', strict: true }));
    router.post(
      '/telemetry/visit',
      wrap(async (req, res) => {
        // The browser asked not to be recorded: honour it and confirm nothing.
        if (req.headers.dnt === '1' || req.headers['sec-gpc'] === '1') {
          res.status(204).end();
          return;
        }
        const input = body(req);
        const user = currentUser(req);
        // By the address, not by the visit: a visit id costs a client nothing to change.
        const key = user ? `t:user:${user.id}` : `t:ip:${clientIp(req)}`;
        if (telemetryLimiter.blocked(key)) throw new AccountError(429, 'Слишком часто.');
        telemetryLimiter.hit(key);
        const batch = sanitizeBatch(input);
        if (!batch) throw new AccountError(400, 'Неверный журнал визита.');
        const accepted = await telemetry.record(batch, {
          ip: clientIp(req),
          sourceHost: sourceHost(req),
          device: deviceOf(req, input),
          // Only learners carry a progress journal; a teacher's own visits stay out of it.
          userId: user?.role === 'student' ? user.id : undefined,
        });
        res.status(202).json({ accepted });
      }),
    );
    router.get(
      '/telemetry/visit',
      wrap(async (req, res) => {
        requireTeacher(req);
        const kind = req.query.kind === 'user' ? 'user' : 'guest';
        res.json({
          visits: await telemetry.list(
            {
              kind,
              errorsOnly: req.query.errors === '1',
              showAutomated: req.query.all === '1',
            },
            (id) => store.findById(id)?.login,
          ),
          retentionDays: 7,
        });
      }),
    );
    router.get(
      '/telemetry/visit/:id',
      wrap(async (req, res) => {
        requireTeacher(req);
        const visit = await telemetry.get(String(req.params.id), (id) => store.findById(id)?.login);
        if (!visit) throw new AccountError(404, 'Визит не найден.');
        res.json({ visit });
      }),
    );
  }

  if (accessHistory) {
    router.get(
      '/telemetry/access-history',
      wrap(async (req, res) => {
        requireTeacher(req);
        const login = typeof req.query.login === 'string' ? req.query.login : undefined;
        res.json({ entries: await accessHistory.list((id) => store.findById(id)?.login, login) });
      }),
    );
  }

  return router;
}
