import { useCallback, useState } from 'react';
import { localStore, STORAGE_KEYS } from '../lib/storage';

export interface LabPanels {
  library: boolean;
  side: boolean;
}

const readPanels = (value: unknown): LabPanels => ({
  library: (value as LabPanels | null)?.library !== false,
  side: (value as LabPanels | null)?.side !== false,
});

/** Which columns of the laboratory are open; the choice is kept for the next visit. */
export function useLabPanels() {
  const [panels, setPanels] = useState<LabPanels>(() =>
    readPanels(localStore.readJson(STORAGE_KEYS.labPanels, (value) => value, null)),
  );
  const toggle = useCallback((panel: keyof LabPanels) => {
    setPanels((value) => {
      const next = { ...value, [panel]: !value[panel] };
      localStore.writeJson(STORAGE_KEYS.labPanels, next);
      return next;
    });
  }, []);
  return { panels, toggle };
}
