import { RequestError } from '../shared/errors';

const payloadFields = new Set(['rtl', 'technology', 'vcd', 'placed', 'report', 'checks']);
export function incrementalStatus<T extends { logs: string; status: string }>(
  result: T,
  offset: number,
) {
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new RequestError('Некорректное смещение журнала.');
  const metadata = Object.fromEntries(
    Object.entries(result).filter(([key]) => !payloadFields.has(key) && key !== 'logs'),
  );
  const logReset = offset > result.logs.length;
  return {
    ...metadata,
    status: result.status,
    logs: result.logs.slice(logReset ? 0 : offset),
    nextLogOffset: result.logs.length,
    logReset,
  };
}
