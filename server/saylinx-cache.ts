import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import { workspace } from './paths';

export interface CachedBitstream {
  file: string;
  sha256: string;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Without a toolchain identity, use the historical key for the shipped demo. */
export function bitstreamKey(
  sources: readonly { name: string; content: string }[],
  toolchain?: string,
): string {
  const files = sources
    .map((file) => [file.name, file.content])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash('sha256')
    .update(
      JSON.stringify([toolchain ? ['saylinx-quartus', toolchain] : 'saylinx-quartus-22.1', files]),
    )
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
    const cached = await this.findLocal(key).catch((error: unknown) => {
      console.warn('Saylinx bitstream cache:', error);
      return undefined;
    });
    return cached ?? this.shipped(key);
  }

  private async findLocal(key: string): Promise<CachedBitstream | undefined> {
    const prefix = `${key}.`;
    const names = await this.entries();
    for (const name of names) {
      if (!name.startsWith(prefix)) continue;
      const file = path.join(this.directory, name);
      const expected = name.slice(prefix.length, -4);
      try {
        if (/^[0-9a-f]{64}$/.test(expected)) {
          const stats = await stat(file);
          if (stats.isFile() && stats.size === SAYLINX_RBF_BYTES) {
            const bytes = await readFile(file);
            if (bytes.length === SAYLINX_RBF_BYTES && sha256(bytes) === expected) {
              const now = new Date();
              await utimes(file, now, now).catch(() => {});
              return { file, sha256: expected };
            }
          }
        }
        await rm(file, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return undefined;
  }

  async shipped(key: string): Promise<CachedBitstream | undefined> {
    const manifest = await this.manifest();
    return this.verifyShipped(Object.hasOwn(manifest, key) ? manifest[key] : undefined);
  }

  private async manifest(): Promise<Record<string, CachedBitstream>> {
    try {
      const value: unknown = JSON.parse(
        await readFile(path.join(this.prebuilt, 'saylinx.json'), 'utf8'),
      );
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, CachedBitstream>)
        : {};
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT')
        return {};
      throw error;
    }
  }

  private async verifyShipped(entry: CachedBitstream | undefined) {
    if (!entry || !/^[\w.-]+\.rbf$/.test(entry.file)) return undefined;
    const file = path.join(this.prebuilt, entry.file);
    const bytes = await readFile(file).catch(() => undefined);
    if (!bytes || bytes.length !== SAYLINX_RBF_BYTES || sha256(bytes) !== entry.sha256)
      return undefined;
    return { file, sha256: entry.sha256 };
  }

  async hasShipped(): Promise<boolean> {
    const manifest = await this.manifest().catch(() => ({}));
    for (const [key, entry] of Object.entries(manifest))
      if (/^[0-9a-f]{64}$/.test(key) && (await this.verifyShipped(entry))) return true;
    return false;
  }

  /** Publish the bitstream and its expected digest in one rename. */
  async store(key: string, source: string, digest: string) {
    await mkdir(this.directory, { recursive: true });
    const target = path.join(this.directory, `${key}.${digest}.rbf`);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await copyFile(source, temporary);
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
    await this.evict();
  }

  private async entries() {
    try {
      return (await readdir(this.directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith('.rbf'))
        .map((entry) => entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private async evict() {
    const names = await this.entries();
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
