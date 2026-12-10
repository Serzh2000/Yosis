// What this browser remembers for the medals: the medals earned once (a medal never goes away) and
// the most points seen (the level never goes down). Per learner, in the same scope as the progress.
import { localStore } from '../../lib/storage';
import { learnerScope } from '../progress';

const key = (userId: string | null, name: string) =>
  `yosis.learn.v3.${learnerScope(userId)}.${name}`;

export function loadMedals(userId: string | null): string[] {
  try {
    const raw: unknown = JSON.parse(localStore.getItem(key(userId, 'medals')) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveMedals(userId: string | null, ids: readonly string[]) {
  const have = new Set(loadMedals(userId));
  if (ids.every((id) => have.has(id))) return;
  localStore.setItem(key(userId, 'medals'), JSON.stringify([...new Set([...have, ...ids])]));
}

export function loadBestPoints(userId: string | null): number {
  const value = Number(localStore.getItem(key(userId, 'best-points')));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function saveBestPoints(userId: string | null, points: number) {
  if (points > loadBestPoints(userId))
    localStore.setItem(key(userId, 'best-points'), String(Math.floor(points)));
}
