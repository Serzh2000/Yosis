import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { setImmediate } from 'node:timers/promises';
import { LabManager } from '../server/lab';
import { SyntaxManager } from '../server/syntax';
import type { Project } from '../shared/types';
import type { YosysWorkerMessage } from '../shared/worker-protocol';

function project(index: number): Project {
  return {
    name: 'queue test',
    top: 'top',
    board: 'tangnano20k',
    files: [{ name: 'top.v', content: `module top; localparam N = ${index}; endmodule` }],
  };
}

function worker(messages?: YosysWorkerMessage[], exitCode = 0) {
  const child = new ChildProcess();
  child.send = () => {
    if (messages)
      queueMicrotask(() => {
        for (const message of messages) child.emit('message', message);
        if (!messages.some((message) => message.type === 'idle'))
          child.emit('close', exitCode, null);
      });
    return true;
  };
  child.kill = () => {
    queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
    return true;
  };
  return child;
}

const design = { top: 'top', nets: 2, ports: [], gates: [], dffs: [] };

function syntaxManager(createWorker: () => ChildProcess) {
  return new (class extends SyntaxManager {
    protected override createWorker() {
      return createWorker();
    }
  })();
}

function labManager(createWorker: () => ChildProcess) {
  return new (class extends LabManager {
    protected override createWorker() {
      return createWorker();
    }
  })();
}

const managers = [
  {
    name: 'syntax',
    create: (spawn: () => ChildProcess) => {
      const manager = syntaxManager(spawn);
      return { close: manager.close.bind(manager), submit: manager.check.bind(manager) };
    },
    success: [],
  },
  {
    name: 'lab',
    create: (spawn: () => ChildProcess) => {
      const manager = labManager(spawn);
      return { close: manager.close.bind(manager), submit: manager.compile.bind(manager) };
    },
    success: [{ type: 'lab', design }] satisfies YosysWorkerMessage[],
  },
];

for (const { name, create, success } of managers) {
  test(`${name} retries interrupted workers, including infrastructure failure replies`, async (t) => {
    let attempts = 0;
    const manager = create(() => {
      attempts++;
      if (attempts === 1) return worker([], 1);
      if (attempts === 2) return worker([{ type: 'failure', error: 'Worker unavailable' }]);
      return worker([...success, { type: 'success' }, { type: 'idle' }]);
    });
    t.after(() => manager.close());
    const signal = new AbortController().signal;
    const first = manager.submit('first', project(0), signal);
    const waiting = manager.submit('waiting', project(0), signal);
    assert.ok((await first).error);
    assert.equal((await waiting).error, 'Worker unavailable');
    assert.equal((await manager.submit('later', project(0), signal)).error, undefined);
    assert.equal((await manager.submit('cached', project(0), signal)).error, undefined);
    assert.equal(attempts, 3);
  });

  test(`${name} reuses a deterministic diagnostic across users`, async (t) => {
    let attempts = 0;
    const manager = create(() => {
      attempts++;
      return worker([{ type: 'failure', error: 'Invalid design', diagnostic: true }]);
    });
    t.after(() => manager.close());
    const signal = new AbortController().signal;
    const answer = await manager.submit('first', project(0), signal);
    assert.equal(answer.error, 'Invalid design');
    assert.deepEqual(await manager.submit('second', project(0), signal), answer);
    assert.equal(attempts, 1);
  });

  test(`${name} admits 64 distinct queued jobs and recovers capacity after cancellation`, async (t) => {
    let attempts = 0;
    const manager = create(() => {
      attempts++;
      return worker();
    });
    t.after(() => manager.close());
    const controllers = Array.from({ length: 64 }, () => new AbortController());
    const jobs = controllers.map((controller, index) =>
      manager.submit(`user-${index}`, project(index), controller.signal),
    );
    // Observe rejections before cancellation or shutdown to catch premature 429s.
    const outcomes = Promise.allSettled(jobs);
    const signal = new AbortController().signal;
    await assert.rejects(manager.submit('overflow', project(64), signal), { status: 429 });
    controllers[39].abort();
    const replacement = manager.submit('replacement', project(65), signal);
    await setImmediate();
    assert.ok(attempts >= 1);
    manager.close();
    const answers = await outcomes;
    assert.ok(answers.every((item) => item.status === 'fulfilled' && item.value.error));
    assert.match((await jobs[39]).error ?? '', /отменена/);
    assert.equal((await replacement).error, 'Сервис завершает работу.');
    await assert.rejects(manager.submit('closed', project(66), signal), { status: 503 });
  });
}

test('Lab does its own compilation after an interrupted syntax check', async (t) => {
  const syntax = syntaxManager(() => worker([], 1));
  const lab = labManager(() => worker([{ type: 'lab', design }, { type: 'success' }]));
  t.after(() => {
    syntax.close();
    lab.close();
  });
  lab.knownCheck = (source) => syntax.known(source);
  const source = project(0);
  const signal = new AbortController().signal;
  assert.ok((await syntax.check('pupil', source, signal)).error);
  assert.equal(syntax.known(source), undefined);
  assert.deepEqual((await lab.compile('other pupil', source, signal)).design, design);
});
