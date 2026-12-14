import { useCallback, useMemo, useState } from 'react';
import type { PhysicalConfig, PhysicalResult } from '../../shared/physical';
import type { Project } from '../../shared/types';
import { resolvePhysicalConfig, samePhysicalConfig } from '../lib/physical-config';
import { sessionStore, STORAGE_KEYS } from '../lib/storage';
import type { JtagIdentity } from '../lib/gowin-jtag';

/**
 * То, что вкладки «Кристалл» и «Подключение» сообщают студии: последнее размещение, найдена ли
 * плата и какой проект в неё записан. Миссия и значки навигации сверяют это с текущим проектом.
 */
export function useHardwareState(project: Project) {
  const key = STORAGE_KEYS.physicalConfig(project.id ?? project.name);
  const saved = useMemo(
    () =>
      sessionStore.readJson(
        key,
        (value) => {
          const config = value as PhysicalConfig;
          return typeof config?.cstFile === 'string' && Number.isFinite(config.frequencyMHz)
            ? config
            : undefined;
        },
        undefined,
      ),
    [key],
  );
  const [selected, setSelected] = useState<{ key: string; config: PhysicalConfig }>();
  const config = resolvePhysicalConfig(project, selected?.key === key ? selected.config : saved);
  const onConfigChange = useCallback(
    (next: PhysicalConfig) => {
      setSelected({ key, config: next });
      sessionStore.writeJson(key, next);
    },
    [key],
  );
  const [physical, setPhysical] = useState<{
    result: PhysicalResult | null;
    snapshot: string;
  }>({ result: null, snapshot: '' });
  const [boardIdentified, setBoardIdentified] = useState(false);
  const [programmed, setProgrammed] = useState<{ snapshot: string; config: PhysicalConfig }>();
  const onPhysicalResult = useCallback(
    (result: PhysicalResult | null, snapshot: string) => setPhysical({ result, snapshot }),
    [],
  );
  const onIdentity = useCallback(
    (identity: JtagIdentity | null) => setBoardIdentified(!!identity),
    [],
  );
  return {
    config,
    onConfigChange,
    physical: {
      ...physical,
      configMatches: !physical.result || samePhysicalConfig(physical.result.config, config),
    },
    boardIdentified,
    programmedSnapshot:
      programmed && samePhysicalConfig(programmed.config, config) ? programmed.snapshot : '',
    onPhysicalResult,
    onIdentity,
    onProgrammed: (snapshot: string) => setProgrammed({ snapshot, config }),
  };
}
