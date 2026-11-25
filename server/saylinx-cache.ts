import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import { workspace } from './paths';

export interface CachedBitstream {
  file: string;
  sha256: string;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** What a Quartus build depends on: the generated project files, nothing else. */
export function bitstreamKey(sources: readonly { name: string; content: string }[]): string {
  const files = sources
    .map((file) => [file.name, file.content])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash('sha256')
    .update(JSON.stringify(['saylinx-quartus-22.1', files]))
    .digest('hex');
}

/**
 * Finished bitstreams by sources. Many pupils build the same example: Quartus runs once and
 * everyone else takes the file. The shipped demo is looked up in `server/prebuilt`, so it needs
 * no Quartus on the server at all. Files are written whole and renamed into place; the oldest
 * are removed past `limit`.
 */
export class BitstreamCache {
  constructor(
    private readonly directory: string,
    private readonly limit = 200,
    private readonly prebuilt = path.join(workspace, 'server', 'prebuilt'),
  ) {}

  /** A verified bitstream for these sources, from the cache or the shipped set. */
  async find(key: string): Promise<CachedBitstream | undefined> {
    const cached = path.join(this.directory, `${key}.rbf`);
    try {
      const stats = await stat(cached);
      if (stats.isFile() && stats.size === SAYLINX_RBF_BYTES) {
        const now = new Date();
        await utimes(cached, now, now).catch(() => {});
        return { file: cached, sha256: sha256(await readFile(cached)) };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return this.shipped(key);
  }

  private async shipped(key: string): Promise<CachedBitstream | undefined> {
    let manifest: Record<string, { file: string; sha256: string }>;
    try {
      manifest = JSON.parse(await readFile(path.join(this.prebuilt, 'saylinx.json'), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    const entry = Object.hasOwn(manifest, key) ? manifest[key] : undefined;
    if (!entry || !/^[\w.-]+\.rbf$/.test(entry.file)) return undefined;
    const file = path.join(this.prebuilt, entry.file);
    const bytes = await readFile(file).catch(() => undefined);
    if (!bytes || bytes.length !== SAYLINX_RBF_BYTES || sha256(bytes) !== entry.sha256)
      return undefined;
    return { file, sha256: entry.sha256 };
  }

  async hasShipped(): Promise<boolean> {
    return readFile(path.join(this.prebuilt, 'saylinx.json')).then(
      () => true,
      () => false,
    );
  }

  /** Keep a finished bitstream (already size-checked by the caller). */
  async store(key: string, source: string) {
    await mkdir(this.directory, { recursive: true });
    const target = path.join(this.directory, `${key}.rbf`);
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      await copyFile(source, temporary);
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
    await this.evict();
  }

  private async evict() {
    const names = (await readdir(this.directory)).filter((name) => name.endsWith('.rbf'));
    if (names.length <= this.limit) return;
    const aged = await Promise.all(
      names.map(async (name) => ({
        name,
        time: (await stat(path.join(this.directory, name)).catch(() => undefined))?.mtimeMs ?? 0,
      })),
    );
    aged.sort((a, b) => a.time - b.time);
    for (const { name } of aged.slice(0, names.length - this.limit))
      await rm(path.join(this.directory, name), { force: true });
  }
}
