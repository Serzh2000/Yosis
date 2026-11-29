import type { BuildStatus } from './types';

// Cyclone IV Device Handbook, volume 1, table 8–2.
export const SAYLINX_RBF_BYTES = 2_944_088 / 8;
export const SAYLINX_JTAG_ID = 0x020f10dd;

export interface SaylinxBuildResult {
  id: string;
  projectHash?: string;
  status: BuildStatus;
  stage: string;
  startedAt: string;
  finishedAt?: string;
  elapsedMs?: number;
  logs: string;
  error?: string;
  sha256?: string;
}
