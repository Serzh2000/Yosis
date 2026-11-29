export const ATTEMPT_CODE_MAX = 4000;
export const ATTEMPT_DETAIL_MAX = 300;

export const attemptText = (raw: unknown, max: number): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const value = raw.replace(/\r/g, '').trim().slice(0, max);
  return value || undefined;
};
