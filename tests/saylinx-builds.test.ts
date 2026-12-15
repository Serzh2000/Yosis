import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { markJob } from '../server/job-retention';
import { allowsLocalQuartus, quartusIdentity, SaylinxBuildManager } from '../server/saylinx-builds';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import { assignSaylinxPin } from '../src/lib/saylinx-pins';
import { readSaylinxConstraints, saylinxDemo } from '../src/lib/saylinx';

function latch() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function waitFor(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await check()) return;
    await setTimeout(10);
  }
  assert.fail('Condition did not complete');
}

class TestLocalBuilds extends SaylinxBuildManager {
  protected override readonly local = true;
  runs = 0;
  identity = 'fixture-installation';

  protected override async installation() {
    return { root: this.root, identity: this.identity };
  }

  protected override async localToolchain() {}

  protected override async runTool(_record: unknown, tool: string, args: string[]) {
    this.runs++;
    if (path.basename(tool) === 'quartus_cpf.exe')
      await writeFile(args.at(-1)!, new Uint8Array(SAYLINX_RBF_BYTES));
  }

  timeout(id: string) {
    this.onTimeout(this.records.get(id)!);
  }
}

test('a failed toolchain probe cools down and Quartus can recover without a restart', async (t) => {
  class RecoveringBuilds extends SaylinxBuildManager {
    protected override readonly local = true;
    probes = 0;
    protected override async installation() {
      return { root: this.root, identity: 'fixture-installation' };
    }
    protected override async localToolchain() {
      if (++this.probes === 1) throw new Error('temporarily unavailable');
    }
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-probe-'));
  const manager = new RecoveringBuilds(path.join(dir, 'jobs'), true);
  t.after(async () => {
    await manager.close();
    await rm(dir, { recursive: true, force: true });
  });
  t.mock.method(console, 'error', () => {});
  const clock = t.mock.method(Date, 'now', () => 100);
  const initial = await Promise.all([manager.health(), manager.health()]);
  assert.ok(initial.every((health) => !health.available));
  assert.equal((await manager.health()).available, false);
  assert.equal(manager.probes, 1);
  clock.mock.mockImplementation(() => 1100);
  assert.equal((await manager.health()).available, true);
  assert.equal((await manager.health()).available, true);
  assert.equal(manager.probes, 2);
});

test('a Quartus update or a changed device database invalidates a persisted build', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-installation-'));
  const bin = path.join(dir, 'bin64');
  const family = path.join(dir, 'common', 'devinfo', 'cycloneive');
  const version = path.join(dir, 'version.txt');
  const database = path.join(family, 'part.ddb');
  const manager = new TestLocalBuilds(path.join(dir, 'jobs'), true);
  t.after(async () => {
    await manager.close();
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(bin, { recursive: true });
  await mkdir(family, { recursive: true });
  for (const tool of ['quartus_sh', 'quartus_map', 'quartus_fit', 'quartus_asm', 'quartus_cpf'])
    await writeFile(path.join(bin, tool + '.exe'), 'compiler');
  await writeFile(database, 'original device data');
  await writeFile(version, 'Version=22.1.0.915');

  const project = structuredClone(saylinxDemo);
  project.files[0].content += '\n// cache identity test\n';
  const request = async () => {
    manager.identity = await quartusIdentity(dir, true);
    return manager.create(project);
  };
  const initial = await request();
  await waitFor(async () => (await manager.get(initial.id)).status === 'success');
  assert.equal((await request()).projectHash, initial.projectHash);
  assert.equal(manager.runs, 2);

  await writeFile(version, 'Version=23.1.0.991');
  const updated = await request();
  await waitFor(async () => (await manager.get(updated.id)).status === 'success');
  assert.notEqual(updated.projectHash, initial.projectHash);
  assert.equal(manager.runs, 4);

  await writeFile(database, 'updated device data and new timing');
  const replaced = await request();
  await waitFor(async () => (await manager.get(replaced.id)).status === 'success');
  assert.notEqual(replaced.projectHash, updated.projectHash);
  assert.equal(manager.runs, 6);
});

test('local Quartus requires a single-user loopback server', async (t) => {
  for (const host of ['127.0.0.1', 'localhost', '::1', '[::1]']) {
    assert.equal(allowsLocalQuartus(host, {}), true);
    assert.equal(allowsLocalQuartus(host, { standalone: true }), false);
    assert.equal(allowsLocalQuartus(host, { publicOrigin: 'https://logra.example' }), false);
    assert.equal(allowsLocalQuartus(host, { users: { student: 'key' } }), false);
  }
  for (const host of ['0.0.0.0', '::', '[::]', '192.168.1.10', 'school.example'])
    assert.equal(allowsLocalQuartus(host, {}), false);

  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-local-policy-'));
  const manager = new TestLocalBuilds(path.join(dir, '.saylinx-builds'), false);
  t.after(async () => {
    await manager.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.deepEqual(await manager.health(), { available: false, demo: false });
  await assert.rejects(() => manager.create(saylinxDemo), { status: 503 });
  assert.equal(manager.runs, 0);
});

test('invalid pin plans and long QSF diagnostics fail before starting Quartus', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-bad-pins-'));
  const manager = new TestLocalBuilds(path.join(dir, '.saylinx-builds'), true);
  t.after(async () => {
    await manager.close();
    await rm(dir, { recursive: true, force: true });
  });
  for (const pin of ['N13', 'H4']) {
    const files = assignSaylinxPin(saylinxDemo.files, 'led[0]', pin).files;
    await assert.rejects(() => manager.create({ ...saylinxDemo, files }), { status: 400 });
  }
  const files = [
    ...saylinxDemo.files,
    {
      name: 'invalid.qsf',
      content: 'invalid\n'.repeat(1000) + 'set_location_assignment PIN_T2 -to extra',
    },
  ];
  const { issues, pins } = readSaylinxConstraints(files);
  assert.equal(issues.length, 21);
  assert.match(issues[0], /invalid\.qsf:1 /);
  assert.match(issues[19], /invalid\.qsf:20 /);
  assert.match(issues[20], /980/);
  assert.ok(pins.some(({ signal }) => signal === 'extra'));
  await assert.rejects(() => manager.create({ ...saylinxDemo, files }), {
    status: 400,
    message: issues.join('\n'),
  });
  assert.equal(manager.runs, 0);
});

test('compiled and cached Saylinx build directories both follow retention', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-retention-'));
  const root = path.join(dir, '.saylinx-builds');
  const previousCount = process.env.YOSIS_JOB_RETAIN_COUNT;
  process.env.YOSIS_JOB_RETAIN_COUNT = '1';
  const manager = new TestLocalBuilds(root, true);
  if (previousCount === undefined) delete process.env.YOSIS_JOB_RETAIN_COUNT;
  else process.env.YOSIS_JOB_RETAIN_COUNT = previousCount;
  t.after(async () => {
    await manager.close();
    await rm(dir, { recursive: true, force: true });
  });

  const legacyId = '00000000-0000-0000-0000-000000000001';
  const legacy = path.join(root, legacyId);
  await mkdir(legacy, { recursive: true });
  await markJob(legacy, legacyId);
  await writeFile(
    path.join(legacy, 'metadata.json'),
    JSON.stringify({ id: legacyId, status: 'success', startedAt: '2020-01-01T00:00:00Z' }),
  );

  const project = structuredClone(saylinxDemo);
  project.files[0].content += '\n// retention test\n';
  const compiled = await manager.create(project);
  const metadata = async (id: string) =>
    JSON.parse(await readFile(path.join(root, id, 'metadata.json'), 'utf8'));
  // Poll the public job state, then check the committed file. Opening metadata.json
  // during each poll can block the writer's atomic rename on Windows.
  await waitFor(async () => (await manager.get(compiled.id)).status === 'success');
  assert.equal((await metadata(compiled.id)).status, 'success');
  assert.match((await metadata(compiled.id)).projectHash, /^[\da-f]{64}$/);
  assert.equal(manager.runs, 2);

  const cached = await manager.create(project);
  assert.equal(cached.status, 'success');
  assert.equal(cached.projectHash, compiled.projectHash);
  assert.equal((await metadata(cached.id)).projectHash, cached.projectHash);
  assert.equal(manager.runs, 2);
  await waitFor(async () => {
    try {
      await stat(path.join(root, compiled.id));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return true;
    }
  });
  assert.equal((await stat(await manager.artifact(cached.id))).size, SAYLINX_RBF_BYTES);
  await assert.rejects(stat(legacy), { code: 'ENOENT' });
});

for (const outcome of ['cancelled', 'error'] as const) {
  test(`local Quartus does not start when a build becomes ${outcome} during the copy`, async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'saylinx-cancel-copy-'));
    const started = latch();
    const resume = latch();
    const copied = latch();
    class DelayedCopy extends TestLocalBuilds {
      protected override async copyLocalSources(sources: string, work: string) {
        started.release();
        await resume.promise;
        await super.copyLocalSources(sources, work);
        copied.release();
      }
    }
    const root = path.join(dir, '.saylinx-builds');
    const manager = new DelayedCopy(root, true);
    t.after(async () => {
      resume.release();
      await manager.close();
      await rm(dir, { recursive: true, force: true });
    });
    const project = structuredClone(saylinxDemo);
    project.files[0].content += '\n// delayed copy test\n';
    const job = await manager.create(project);
    await started.promise;
    if (outcome === 'cancelled') await manager.cancel(job.id);
    else manager.timeout(job.id);
    resume.release();
    await copied.promise;
    await waitFor(async () => (await manager.get(job.id)).status === outcome);
    await setImmediate();
    assert.equal(manager.runs, 0);
  });
}
