// Notices of new medals while the learner studies. The medals are worked out in the browser from
// the progress of every book (and, with an account, from the checks the server holds); the ones
// already shown are remembered, so a medal is announced once. What arrives from another device is
// not news: it is marked as seen without a notice. A new level is announced in the same queue,
// after the medals that brought it, so two rewards never lie on the screen at once.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Achievement } from '../../../shared/activity';
import { levelFor, type Experience } from '../../../shared/experience';
import type { WireProgress } from '../../../shared/learn-sync';
import { localStore } from '../../lib/storage';
import { books } from '../content/books';
import { learnerScope } from '../progress';
import { api, type Attempt } from './api';
import { activityOf } from './cabinet-logic';
import { loadBestPoints, loadMedals, saveBestPoints, saveMedals } from './medal-store';
import { toWire, type ProgressSync } from './sync';

/** Medals the lessons already announce in their own way (first LED, first program, a finished book). */
const ANNOUNCED_ELSEWHERE = new Set(['first-led', 'first-program', 'book']);

const seenKey = (owner: string | null) => `yosis.learn.v3.${learnerScope(owner)}.medals-seen`;

function readSeen(owner: string | null): Set<string> | null {
  try {
    const raw: unknown = JSON.parse(localStore.getItem(seenKey(owner)) ?? 'null');
    return Array.isArray(raw)
      ? new Set(raw.filter((id): id is string => typeof id === 'string'))
      : null;
  } catch {
    return null;
  }
}

/** The medals and the level from what this browser holds, and from the account's checks if any. */
export function localStanding(
  sync: ProgressSync,
  owner: string | null,
  attempts: Attempt[],
  stored: readonly string[],
  floor: number,
  now = Date.now(),
): { earned: Achievement[]; xp: Experience } {
  // The times of the tasks matter: streaks and «Рабочий день» count days.
  const wire: WireProgress = {};
  for (const book of books)
    wire[book.id] = toWire(
      sync.loadBookProgress(owner, book.id),
      sync.loadStamps(book.id, owner),
      now,
    );
  const info = activityOf(wire, attempts, now, stored, floor);
  return { earned: info.achievements.filter((item) => item.earned), xp: info.xp };
}

/** A notice of the lessons: a new medal, or a new level. */
export type Notice = { kind: 'medal'; medal: Achievement } | { kind: 'level'; xp: Experience };

/**
 * Works the medals out again whenever the progress (a new object on every change) changes, queues
 * the new ones as notices, and keeps the account's copy of medals and points up to date.
 */
export function useMedalNotices(
  sync: ProgressSync,
  /** The learner's id; null for a guest. */
  owner: string | null,
  progress: unknown,
  /** With an account of a student the server's checks and medals are read and written. */
  remote: boolean,
) {
  const [queue, setQueue] = useState<Notice[]>([]);
  const [xp, setXp] = useState<Experience | null>(null);
  const server = useRef<{ attempts: Attempt[]; medals: string[]; best: number }>({
    attempts: [],
    medals: [],
    best: 0,
  });
  const sent = useRef('');
  const check = useCallback(
    (silent: boolean) => {
      const stored = [...new Set([...loadMedals(owner), ...server.current.medals])];
      const floor = Math.max(loadBestPoints(owner), server.current.best);
      const { earned, xp: now } = localStanding(
        sync,
        owner,
        server.current.attempts,
        stored,
        floor,
      );
      setXp(now);
      const seen = readSeen(owner);
      const fresh = earned.filter((item) => !(seen ?? new Set()).has(item.id));
      const news: Notice[] = [];
      if (fresh.length || !seen) {
        localStore.setItem(
          seenKey(owner),
          JSON.stringify([...(seen ?? []), ...fresh.map((item) => item.id)]),
        );
        // The first look (nothing remembered yet): the medals already earned are not news.
        if (seen)
          for (const medal of fresh)
            if (!ANNOUNCED_ELSEWHERE.has(medal.id)) news.push({ kind: 'medal', medal });
      }
      const best = loadBestPoints(owner);
      if (now.points > best) {
        saveBestPoints(owner, now.points);
        if (best > 0 && now.level > levelFor(best)) news.push({ kind: 'level', xp: now });
      }
      saveMedals(
        owner,
        earned.map((item) => item.id),
      );
      if (!silent && news.length) setQueue((list) => [...list, ...news]);
      // What the account does not know yet goes up, once per change.
      if (remote) {
        const ids = earned.map((item) => item.id);
        const have = new Set(server.current.medals);
        const body = JSON.stringify([ids, now.points]);
        if (
          (ids.some((id) => !have.has(id)) || now.points > server.current.best) &&
          body !== sent.current
        ) {
          sent.current = body;
          api
            .rememberMedals(ids, now.points, owner ?? undefined)
            .then((answer) => {
              server.current.medals = answer.medals;
              server.current.best = answer.bestPoints;
            })
            .catch(() => {
              sent.current = '';
            });
        }
      }
    },
    [sync, owner, remote],
  );
  const first = useRef(true);
  useEffect(() => {
    check(first.current);
    first.current = false;
  }, [check, progress]);
  // Progress that came from the server was earned elsewhere: seen, not announced.
  useEffect(
    () =>
      sync.onApplied((_, appliedOwner) => {
        if (appliedOwner === owner) check(true);
      }),
    [sync, check, owner],
  );
  // With an account, its checks and medals count too (they come from other devices as well).
  useEffect(() => {
    server.current = { attempts: [], medals: [], best: 0 };
    sent.current = '';
    if (!remote) return;
    let alive = true;
    api
      .myAttempts()
      .then((answer) => {
        if (!alive) return;
        server.current = {
          attempts: answer.attempts,
          medals: answer.medals ?? [],
          best: answer.bestPoints ?? 0,
        };
        check(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [remote, check]);
  const dismiss = useCallback(() => setQueue((now) => now.slice(1)), []);
  return { notice: queue[0] ?? null, dismiss, xp };
}
