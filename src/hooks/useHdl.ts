import { useSyncExternalStore } from 'react';
import { loadHdl, saveHdl, subscribeHdl, type Hdl } from '../lib/hdl';

/** Язык кода и способ его поменять: все переключатели студии показывают одно и то же. */
export function useHdl(): readonly [Hdl, (next: Hdl) => void] {
  return [useSyncExternalStore(subscribeHdl, loadHdl, loadHdl), saveHdl];
}
