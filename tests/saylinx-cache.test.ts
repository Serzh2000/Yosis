import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import { saylinxDemo } from '../src/lib/saylinx';
import { SaylinxBuildManager } from '../server/saylinx-builds';
import { BitstreamCache, bitstreamKey } from '../server/saylinx-cache';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const image = (seed: number) =>
  Uint8Array.from({ length: SAYLINX_RBF_BYTES }, (_, i) => (i + seed) & 255);

test('the key depends on file contents and ignores their order', () => {
  const a = { name: 'top.v', content: 'module top; endmodule' };
  const b = { name: 'yosis.qsf', content: 'x' };
  assert.equal(bitstreamKey([a, b]), bitstreamKey([b, a]));
  assert.notEqual(bitstreamKey([a, b]), bitstreamKey([{ ...a, content: a.content + ' ' }, b]));
});

test('the cache keeps finished bitstreams, rejects truncated ones and drops the oldest', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-cache-'));
  try {
    const cache = new BitstreamCache(path.join(dir, 'cache'), 2, path.join(dir, 'none'));
    const source = path.join(dir, 'in.rbf');
    assert.equal(await cache.find('a'.repeat(64)), undefined);
    for (const [index, key] of ['1', '2', '3'].entries()) {
      await writeFile(source, image(index));
      const digest = sha(image(index));
      await cache.store(key.repeat(64), source, digest);
      const old = new Date(Date.now() - (10 - index) * 1000);
      await utimes(path.join(dir, 'cache', `${key.repeat(64)}.${digest}.rbf`), old, old).catch(
        () => {},
      );
    }
    assert.equal(await cache.find('1'.repeat(64)), undefined, 'the oldest is dropped');
    const hit = await cache.find('3'.repeat(64));
    assert.equal(hit?.sha256, sha(image(2)));
    assert.ok(hit);
    await writeFile(hit.file, image(42));
    assert.equal(await cache.find('3'.repeat(64)), undefined);
    await assert.rejects(stat(hit.file), { code: 'ENOENT' });
    const truncated = path.join(dir, 'cache', `${'4'.repeat(64)}.${sha(image(2))}.rbf`);
    await writeFile(truncated, new Uint8Array(10));
    assert.equal(await cache.find('4'.repeat(64)), undefined);
    await assert.rejects(stat(truncated), { code: 'ENOENT' });
    const legacy = path.join(dir, 'cache', `${'5'.repeat(64)}.rbf`);
    await writeFile(legacy, image(0));
    assert.equal(await cache.find('5'.repeat(64)), undefined);
    await assert.rejects(stat(legacy), { code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the shipped demo needs no Quartus and matches the current demo sources', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-demo-'));
  const saved = { root: process.env.YOSIS_QUARTUS_ROOT, local: process.env.YOSIS_QUARTUS_LOCAL };
  delete process.env.YOSIS_QUARTUS_ROOT;
  delete process.env.YOSIS_QUARTUS_LOCAL;
  const manager = new SaylinxBuildManager(path.join(dir, 'builds'));
  try {
    assert.deepEqual(await manager.health(), { available: false, demo: true });
    const job = await manager.create(saylinxDemo);
    assert.equal(job.status, 'success', 'run `mkdemo` again if the demo sources changed');
    const bytes = await readFile(await manager.artifact(job.id));
    assert.equal(bytes.length, SAYLINX_RBF_BYTES);
    assert.equal(sha(bytes), job.sha256);
    const artifact = await manager.artifact(job.id);
    bytes[0] ^= 1;
    await writeFile(artifact, bytes);
    assert.equal((await manager.get(job.id)).status, 'error');
    await assert.rejects(manager.artifact(job.id), { status: 404 });
    bytes[0] ^= 1;
    await writeFile(artifact, bytes);
    assert.equal((await manager.get(job.id)).status, 'success');

    const changed = structuredClone(saylinxDemo);
    changed.files[0].content += '\n// changed\n';
    await assert.rejects(() => manager.create(changed), /недоступна/);
  } finally {
    await manager.close();
    Object.assign(
      process.env,
      Object.fromEntries(
        Object.entries({
          YOSIS_QUARTUS_ROOT: saved.root,
          YOSIS_QUARTUS_LOCAL: saved.local,
        }).filter(([, value]) => value !== undefined),
      ),
    );
    await rm(dir, { recursive: true, force: true });
  }
});

test('shipped demo health requires an image with the expected length and digest', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-demo-health-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const prebuilt = path.join(dir, 'prebuilt');
  const cachePath = path.join(dir, 'cache');
  const cache = new BitstreamCache(cachePath, 2, prebuilt);
  const key = 'a'.repeat(64);
  const good = image(0);
  const file = path.join(prebuilt, 'demo.rbf');
  await mkdir(prebuilt);
  await writeFile(
    path.join(prebuilt, 'saylinx.json'),
    JSON.stringify({
      ['b'.repeat(64)]: { file: 'missing.rbf', sha256: sha(good) },
      [key]: { file: 'demo.rbf', sha256: sha(good) },
    }),
  );
  for (const bytes of [undefined, good.slice(0, -1), image(1)]) {
    if (bytes) await writeFile(file, bytes);
    assert.equal(await cache.hasShipped(), false);
    assert.equal(await cache.find(key), undefined);
  }
  await writeFile(file, good);
  assert.equal(await cache.hasShipped(), true);
  assert.deepEqual(await cache.find(key), { file, sha256: sha(good) });
  await writeFile(cachePath, 'blocks the optional cache directory');
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(await cache.find(key), { file, sha256: sha(good) });
  assert.equal(warn.mock.callCount(), 1);
  await writeFile(file, image(1));
  assert.equal(await cache.find(key), undefined, 'the shipped digest is still checked');
});
