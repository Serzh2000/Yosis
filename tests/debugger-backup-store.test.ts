import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DebuggerBackupStore } from '../server/debugger-backup-store';

test('recovery images validate hashes, stay immutable, and are isolated by owner', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'yosis-backups-'));
  try {
    const store = new DebuggerBackupStore(root, 512 * 1024);
    const bytes = Buffer.alloc(512 * 1024, 0x5a);
    const hash = createHash('sha256').update(bytes).digest('hex');
    await store.save('alice', '248602f5b735', hash, bytes);
    await store.save('alice', '248602f5b735', hash, bytes);
    assert.deepEqual(await store.read('alice', '248602f5b735', hash), bytes);
    await assert.rejects(store.read('bob', '248602f5b735', hash), /не найдена/);
    await assert.rejects(store.save('alice', '../escape', hash, bytes), /идентификатор/);
    await assert.rejects(store.save('alice', '248602f5b735', '0'.repeat(64), bytes), /SHA-256/);
    const another = Buffer.alloc(bytes.length, 1);
    await assert.rejects(
      store.save(
        'alice',
        '248602f5b735',
        createHash('sha256').update(another).digest('hex'),
        another,
      ),
      /места/,
    );
    const namespace = createHash('sha256').update('alice').digest('hex');
    await writeFile(
      path.join(root, namespace, `248602f5b735-${hash}.bin`),
      Buffer.alloc(bytes.length),
    );
    await assert.rejects(store.read('alice', '248602f5b735', hash), /повреждена/);
    const orphan = path.join(root, namespace, '.interrupted.tmp');
    await writeFile(orphan, Buffer.alloc(1));
    await Promise.all([
      store.save('alice', '248602f5b735', hash, bytes),
      store.save('alice', '248602f5b735', hash, bytes),
    ]);
    assert.deepEqual(
      await new DebuggerBackupStore(root).read('alice', '248602f5b735', hash),
      bytes,
    );
    assert.deepEqual(
      (await store.list('alice', '248602f5b735')).map((item) => item.hash),
      [hash],
    );
    assert.equal(
      (await readdir(path.join(root, namespace))).filter((name) => name.endsWith('.tmp')).length,
      1,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('repairing a legacy server backup leaves it first after restarting the store', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'yosis-backups-'));
  const owner = 'alice';
  const chipId = '248602f5b735';
  try {
    const store = new DebuggerBackupStore(root);
    const factory = Buffer.alloc(512 * 1024, 1);
    const custom = Buffer.alloc(factory.length, 2);
    const [first, second] = [factory, custom].map((bytes) =>
      createHash('sha256').update(bytes).digest('hex'),
    );
    await store.save(owner, chipId, first, factory);
    const namespace = createHash('sha256').update(owner).digest('hex');
    const file = path.join(root, namespace, chipId + '-' + first + '.bin');
    await rm(file + '.created-at');
    const before = (await store.list(owner, chipId))[0].createdAt;
    await store.save(owner, chipId, second, custom);
    await writeFile(file, Buffer.alloc(factory.length));
    await store.save(owner, chipId, first, factory);
    const reopened = new DebuggerBackupStore(root);
    const images = await reopened.list(owner, chipId);
    assert.deepEqual(
      images.map(({ hash }) => hash),
      [first, second],
    );
    assert.equal(images[0].createdAt, before);
    assert.deepEqual(await reopened.read(owner, chipId, first), factory);
    assert.deepEqual(await reopened.read(owner, chipId, second), custom);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
