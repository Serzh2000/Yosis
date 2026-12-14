import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { BuildManager } from '../server/builds';
import { PhysicalManager } from '../server/physical';
import { SimulationManager } from '../server/simulations';
import { SaylinxBuildManager } from '../server/saylinx-builds';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import type { BuildResult, Project } from '../shared/types';
import type { YosysWorkerMessage } from '../shared/worker-protocol';

const project: Project = {
  name: 'artifact persistence',
  board: 'tangnano20k',
  top: 'top',
  files: [{ name: 'top.v', content: 'module top(input a, output y); assign y = ~a; endmodule' }],
};

type BuildRecord = Parameters<BuildManager['persist']>[0];

test('reopening a completed build requires the netlists for that board, including legacy metadata', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'yosis-reopen-'));
  const manager = new BuildManager(directory);
  t.after(async () => {
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  });
  for (const board of ['saylinx', 'tangnano20k'] as const) {
    for (const legacy of [false, true]) {
      const id = randomUUID();
      const dir = path.join(directory, id);
      await mkdir(dir);
      await writeFile(
        path.join(dir, 'metadata.json'),
        JSON.stringify({
          id,
          status: 'success',
          diagnostics: [],
          board: legacy ? undefined : board,
        }),
      );
      if (legacy)
        await writeFile(path.join(dir, 'project.json'), JSON.stringify({ ...project, board }));
      await writeFile(path.join(dir, 'logs.txt'), 'done');
      const expectStatus = async (status: string) => {
        assert.equal((await manager.status(id)).status, status);
        const result = await manager.get(id);
        assert.equal(result.status, status);
        if (status === 'error') assert.match(result.error!, /синтез заново/);
      };
      await expectStatus('error');
      await writeFile(path.join(dir, 'rtl.json'), '{"modules":{}}');
      await expectStatus(board === 'saylinx' ? 'success' : 'error');
      await writeFile(path.join(dir, 'technology.json'), '{"modules":{}}');
      await expectStatus('success');
      await writeFile(path.join(dir, 'rtl.json'), '');
      await expectStatus('error');
      for (const bad of ['{', 'null', '{}', '{"modules":[]}']) {
        await writeFile(path.join(dir, 'rtl.json'), bad);
        const broken = await manager.get(id);
        assert.equal(broken.status, 'error');
        assert.equal(broken.rtl, undefined);
      }
    }
  }
});

async function storedJob(t: test.TestContext, metadata: object = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'yosis-job-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = randomUUID();
  const dir = path.join(root, id);
  await mkdir(dir);
  const write = (name: string, data: string | Buffer) => writeFile(path.join(dir, name), data);
  await write('metadata.json', JSON.stringify({ id, status: 'success', ...metadata }));
  await write('logs.txt', 'done');
  return { root, id, dir, write };
}

test('a restored simulation reports a missing, oversize or malformed waveform as a failed job', async (t) => {
  const { root, id, write } = await storedJob(t);
  const manager = new SimulationManager(root);
  t.after(() => manager.close());
  for (const content of [undefined, '', Buffer.alloc(16 * 1024 * 1024 + 1)]) {
    if (content !== undefined) await write('wave.vcd', content);
    assert.equal((await manager.status(id)).status, 'error');
    const failed = await manager.get(id);
    assert.match(failed.error!, /симуляцию заново/);
    assert.equal(failed.vcd, undefined);
    assert.equal(failed.logs, 'done');
  }
  await write('wave.vcd', 'bad waveform, no VCD definitions');
  assert.equal((await manager.get(id)).status, 'error');
  const vcd = '$enddefinitions $end\n#0\n';
  await write('wave.vcd', vcd);
  assert.equal((await manager.status(id)).status, 'success');
  assert.equal((await manager.get(id)).vcd, vcd);
});

test('physical jobs keep a valid placement without timing and require a bitstream only when promised', async (t) => {
  for (const bitstreamAvailable of [false, true]) {
    const { root, id, write } = await storedJob(t, { bitstreamAvailable });
    const builds = new BuildManager(root);
    const manager = new PhysicalManager(root, builds);
    t.after(async () => {
      await manager.close();
      await builds.close();
    });
    assert.equal((await manager.status(id)).status, 'error');
    await write('placement.json', '{"modules":{"top":{}}}');
    assert.equal((await manager.status(id)).status, bitstreamAvailable ? 'error' : 'success');
    const placement = await manager.get(id);
    assert.ok(placement.placed);
    assert.equal(placement.bitstreamAvailable, false);
    await write('design.fs', 'test');
    assert.equal((await manager.get(id)).status, 'success');
    await write('placement.json', 'null');
    const incomplete = await manager.get(id);
    assert.equal(incomplete.status, 'error');
    assert.equal(incomplete.bitstreamAvailable, false);
    await assert.rejects(manager.artifact(id, 'design.fs'), { status: 404 });
  }
});

test('restored Saylinx jobs verify the size and digest before offering a download', async (t) => {
  const data = Buffer.alloc(SAYLINX_RBF_BYTES, 7);
  const { root, id, write } = await storedJob(t, {
    sha256: createHash('sha256').update(data).digest('hex'),
  });
  const manager = new SaylinxBuildManager(root, false);
  t.after(() => manager.close());
  assert.equal((await manager.status(id)).status, 'error');
  await write('design.rbf', data.subarray(1));
  assert.equal((await manager.status(id)).status, 'error');
  await write('design.rbf', data);
  assert.equal((await manager.get(id)).status, 'success');
  data[0] ^= 1;
  await write('design.rbf', data);
  await assert.rejects(manager.artifact(id), { status: 404 });
  assert.equal((await manager.get(id)).status, 'error');
});

async function waitForResult(manager: BuildManager, id: string) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const result = await manager.get(id);
    if (result.status !== 'queued' && result.status !== 'running') return result;
    assert.ok(Date.now() < deadline, 'The build should leave the queue and finish');
    await setTimeout(20);
  }
}

for (const { target, fails } of [
  { target: 'rtl', fails: true },
  { target: 'technology', fails: true },
  { target: 'metadata', fails: true },
  { target: 'metadata', fails: false },
] as const) {
  test(
    `build waits for ${target} before publishing ${fails ? 'a disk error' : 'success'}`,
    {
      timeout: 20_000,
    },
    async (t) => {
      let attemptedSuccess!: () => void;
      let allowWrite!: () => void;
      const finishing = new Promise<void>((resolve) => {
        attemptedSuccess = resolve;
      });
      const pendingWrite = new Promise<void>((resolve) => {
        allowWrite = resolve;
      });
      const message = `Could not write ${target}`;
      const write = (action: () => Promise<void>) => async () => {
        await pendingWrite;
        if (fails) throw new Error(message);
        await action();
      };
      class DelayedDisk extends BuildManager {
        private injected = false;
        private rejectedErrorSnapshot = false;

        protected override createWorker() {
          const child = new ChildProcess();
          child.send = () => {
            queueMicrotask(() => {
              const netlist = { creator: 'test', modules: {} };
              const messages = [
                { type: 'netlist', name: 'rtl', netlist },
                { type: 'netlist', name: 'technology', netlist },
                { type: 'success' },
              ] satisfies YosysWorkerMessage[];
              for (const message of messages) child.emit('message', message);
              child.emit('close', 0, null);
            });
            return true;
          };
          return child;
        }

        protected override persist(record: BuildRecord, action: () => Promise<void>) {
          if (target !== 'metadata' && record.result[target] && !this.injected) {
            this.injected = true;
            return super.persist(record, write(action));
          }
          return super.persist(record, action);
        }

        protected override snapshotWriter(
          record: BuildRecord,
          result: BuildResult = record.result,
        ) {
          const action = super.snapshotWriter(record, result);
          if (target === 'metadata' && result.status === 'success' && !this.injected) {
            this.injected = true;
            return write(action);
          }
          if (target === 'rtl' && result.status === 'error' && !this.rejectedErrorSnapshot) {
            this.rejectedErrorSnapshot = true;
            return async () => {
              throw new Error('Could not save the first error snapshot');
            };
          }
          return action;
        }

        protected override finish(...args: Parameters<BuildManager['finish']>) {
          if (args[1] === 'success') attemptedSuccess();
          return super.finish(...args);
        }
      }
      if (fails) t.mock.method(console, 'error', () => {});
      const previous = process.env.YOSIS_BUILD_CONCURRENCY;
      process.env.YOSIS_BUILD_CONCURRENCY = '1';
      const directory = await mkdtemp(path.join(tmpdir(), 'yosis-job-write-'));
      const manager = new DelayedDisk(directory);
      t.after(async () => {
        if (previous === undefined) delete process.env.YOSIS_BUILD_CONCURRENCY;
        else process.env.YOSIS_BUILD_CONCURRENCY = previous;
        allowWrite();
        await manager.close();
        await rm(directory, { recursive: true, force: true });
      });

      const { id } = await manager.create(project);
      const queued = await manager.create(project);
      await finishing;
      assert.equal((await manager.get(id)).status, 'running');
      assert.equal((await manager.status(id)).status, 'running');
      assert.equal((await manager.get(queued.id)).status, 'queued');
      const metadata = path.join(directory, id, 'metadata.json');
      assert.notEqual(JSON.parse(await readFile(metadata, 'utf8')).status, 'success');
      allowWrite();

      const live = await waitForResult(manager, id);
      const reopened = new BuildManager(directory);
      const stored = await reopened.get(id);
      assert.equal(stored.status, fails ? 'error' : 'success');
      assert.equal(live.status, stored.status);
      assert.equal(live.error, fails ? message : undefined);
      assert.equal(stored.error, live.error);
      assert.equal((await reopened.status(id)).status, stored.status);
      if (target !== 'metadata') {
        await assert.rejects(access(path.join(directory, id, `${target}.json`)), {
          code: 'ENOENT',
        });
      } else {
        assert.ok(stored.rtl && stored.technology);
      }
      assert.equal((await waitForResult(manager, queued.id)).status, 'success');
      const truncated = path.join(directory, queued.id, 'rtl.json');
      await writeFile(truncated, '{"modules":{}}');
      assert.equal((await manager.status(queued.id)).status, 'error');
      assert.equal(
        (await manager.get(queued.id)).diagnostics.filter((d) => d.severity === 'error').length,
        1,
      );
      const status = await reopened.status(queued.id);
      assert.equal(status.status, 'error');
      assert.equal('artifactBytes' in status, false);
      assert.equal((await reopened.get(queued.id)).status, 'error');
    },
  );
}
