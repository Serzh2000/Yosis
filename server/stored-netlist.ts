import { readFile } from 'node:fs/promises';
import type { YosysNetlist } from '../shared/types';

/** Failed jobs may have left a partial file. Never pass malformed JSON on to the viewer. */
export async function readStoredNetlist(filename: string): Promise<YosysNetlist | undefined> {
  try {
    const netlist = JSON.parse(await readFile(filename, 'utf8'));
    if (!netlist?.modules || typeof netlist.modules !== 'object' || Array.isArray(netlist.modules))
      return undefined;
    return netlist;
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      ['ENOENT', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
    )
      return undefined;
    throw error;
  }
}
