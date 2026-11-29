import { localStore, type KeyValueStore } from '../lib/storage';
import { legacyOwnerKey } from './account/sync';

type DraftKind = 'draft' | 'circuit';
type Storage = Pick<KeyValueStore, 'getItem' | 'setItem' | 'removeItem'>;
const scope = (user: string | null) => (user ? `user:${encodeURIComponent(user)}` : 'guest');

export function exerciseDraft(
  kind: DraftKind,
  page: string,
  user: string | null,
  store: Storage = localStore,
) {
  const owner = scope(user);
  const key = `yosis.learn.v2.${kind}.${owner}.${page}`;
  const legacy = `yosis.learn.v1.${kind}.${page}`;
  const ownsLegacy = () => {
    try {
      const legacyUser: unknown = JSON.parse(store.getItem(legacyOwnerKey) ?? 'null');
      return scope(typeof legacyUser === 'string' ? legacyUser : null) === owner;
    } catch {
      return false;
    }
  };
  const limit = kind === 'draft' ? 100_000 : 200_000;
  return {
    load: () => store.getItem(key) ?? (ownsLegacy() ? store.getItem(legacy) : null),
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
