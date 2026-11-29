import { localStore, type KeyValueStore } from '../lib/storage';
import { learnerScope, legacyOwnerKey } from './progress';

type DraftKind = 'draft' | 'circuit';
type Storage = Pick<KeyValueStore, 'getItem' | 'setItem' | 'removeItem'>;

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
  return {
    load: () => store.getItem(key) ?? (ownsLegacy() ? store.getItem(legacy) : null),
    hasRecovery: () => canRecover() && store.getItem(legacy) !== null,
    recover: () => (canRecover() ? store.getItem(legacy) : null),
    recoveryFilename: page + '-old.' + (kind === 'draft' ? 'v' : 'ysch'),
    save(value: string): 'saved' | 'too-large' | 'unavailable' {
      if (value.length > limit) return 'too-large';
      if (!store.setItem(key, value)) return 'unavailable';
      if (ownsLegacy()) store.removeItem(legacy);
      return 'saved';
    },
    clear() {
      if (ownsLegacy()) store.removeItem(legacy);
      store.removeItem(key);
    },
  };
}
