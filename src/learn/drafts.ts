import { localStore, type KeyValueStore } from '../lib/storage';
import { learnerScope, legacyOwnerKey } from './progress';

type DraftKind = 'draft' | 'circuit';
type Storage = Pick<KeyValueStore, 'getItem' | 'setItem' | 'removeItem'> &
  Partial<Pick<KeyValueStore, 'getItemStrict'>>;
export type DraftIssue = 'too-large' | 'unavailable' | 'conflict';
type Pending = { value: string; base: string | null | undefined; issue: DraftIssue };
// Keep only unconfirmed edits. The owner, page and kind are all part of the key.
const unsaved = new WeakMap<Storage, Map<string, Pending>>();

function warnOnLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

export function exerciseDraft(
  kind: DraftKind,
  page: string,
  user: string | null,
  store: Storage = localStore,
) {
  const owner = learnerScope(user);
  const key = `yosis.learn.v2.${kind}.${owner}.${page}`;
  const legacy = `yosis.learn.v1.${kind}.${page}`;
  const legacyUser = (): string | null => {
    try {
      const value: unknown = JSON.parse(store.getItem(legacyOwnerKey) ?? 'null');
      return typeof value === 'string' && value ? value : null;
    } catch {
      return null;
    }
  };
  const ownsLegacy = () => user !== null && legacyUser() === user;
  const canRecover = () => user !== null && legacyUser() === null;
  const limit = kind === 'draft' ? 100_000 : 200_000;
  const pending = unsaved.get(store) ?? new Map<string, Pending>();
  unsaved.set(store, pending);
  const remember = (edit?: Pending) => {
    if (edit) pending.set(key, edit);
    else pending.delete(key);
    if (store === localStore && typeof window !== 'undefined') {
      if (pending.size) window.addEventListener('beforeunload', warnOnLeave);
      else window.removeEventListener('beforeunload', warnOnLeave);
    }
  };
  const read = () => {
    try {
      const get = (name: string) =>
        store.getItemStrict ? store.getItemStrict(name) : store.getItem(name);
      return get(key) ?? (ownsLegacy() ? get(legacy) : null);
    } catch {
      return undefined;
    }
  };
  const prior = pending.get(key);
  let base = prior ? prior.base : read();
  return {
    load: () => read() ?? null,
    open: () => pending.get(key)?.value ?? base ?? null,
    issue: () => pending.get(key)?.issue ?? (base === undefined ? 'unavailable' : null),
    filename: page + (kind === 'draft' ? '.v' : '.ysch'),
    discard() {
      const latest = read();
      if (latest === undefined) return false;
      base = latest;
      remember();
      return true;
    },
    hasRecovery: () => canRecover() && store.getItem(legacy) !== null,
    recover: () => (canRecover() ? store.getItem(legacy) : null),
    recoveryFilename: page + '-old.' + (kind === 'draft' ? 'v' : 'ysch'),
    save(value: string): 'saved' | DraftIssue {
      const fail = (issue: DraftIssue) => {
        remember({ value, base, issue });
        return issue;
      };
      if (value.length > limit) return fail('too-large');
      const current = read();
      if (current === undefined) return fail('unavailable');
      if (current !== (base ?? null) && current !== value) return fail('conflict');
      if (!store.setItem(key, value)) return fail('unavailable');
      base = value;
      remember();
      if (ownsLegacy()) store.removeItem(legacy);
      return 'saved';
    },
    clear() {
      if (base === undefined || read() !== base) return false;
      if (ownsLegacy()) store.removeItem(legacy);
      store.removeItem(key);
      if (read() !== null) return false;
      base = null;
      remember();
      return true;
    },
  };
}
