import { ApiError, request } from './api';
import { translateServerMessage } from './i18n';

interface JobRecord {
  id: string;
  status: string;
  logs: string;
}

type JobUpdate<T> = Partial<T> & {
  status: string;
  logs: string;
  nextLogOffset: number;
  logReset: boolean;
};

/** Журнал в том виде, как его отдал сервер: смещение считается по нему, а не по переведённому. */
const rawLogs = new WeakMap<object, string>();

const terminalStatuses = new Set(['success', 'error', 'cancelled']);

export function jobUnavailable(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 404 || cause.status === 410);
}

export function pollRetryDelay(failures: number): number {
  return Math.min(10_000, 300 * 2 ** Math.min(failures, 6));
}

/** The server repeats every field on each poll: they are the same as far as the holder can tell. */
function sameFields(current: object, metadata: object) {
  const before = current as Record<string, unknown>;
  return Object.entries(metadata).every(
    ([key, value]) => JSON.stringify(before[key]) === JSON.stringify(value),
  );
}

/**
 * Poll small metadata and new log text; download artifacts once at completion.
 * A poll that brought nothing new hands back the same object, so nobody redraws for it.
 */
export async function pollJob<T extends JobRecord>(
  endpoint: string,
  current: T,
  signal: AbortSignal,
): Promise<T> {
  const previousLogs = rawLogs.get(current) ?? current.logs;
  const update = await request<JobUpdate<T>>(
    `${endpoint}/status?logOffset=${previousLogs.length}`,
    { signal },
  );
  if (terminalStatuses.has(update.status)) {
    const final = await request<T>(endpoint, { signal });
    return { ...final, logs: translateServerMessage(final.logs) };
  }
  const { logs, logReset, nextLogOffset: _offset, ...metadata } = update;
  const raw = logReset ? logs : previousLogs + logs;
  if (raw === previousLogs && sameFields(current, metadata)) return current;
  const next = { ...current, ...metadata, logs: translateServerMessage(raw) } as T;
  rawLogs.set(next, raw);
  return next;
}
