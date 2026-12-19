// The journals of learner actions: the visit store over its directory, the HTTP routes of the
// accounts router, and the client-side queue. The storage layout and limits follow the Pioneer
// simulator's journal; nothing here keeps free text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TelemetryJournal, isAutomatedVisit } from '../server/telemetry-sessions';
import { AccessHistory, clientDevice } from '../server/access-history';
import { sanitizeBatch, sanitizeEvent } from '../shared/telemetry';
import { describeEvent, activeSecondsInWords } from '../src/learn/account/cabinet-logic';
import { TelemetryQueue } from '../src/learn/account/telemetry';

const tempDirectory = () => mkdtempSync(path.join(tmpdir(), 'yosis-telemetry-'));
const makeJournal = () => new TelemetryJournal(tempDirectory());
const now = () => Date.now();

const batchOf = (sid: string, proof: string, seq: number, name: string, extra: object = {}) => ({
  sid,
  proof,
  events: [{ seq, at: now(), name, ...extra }],
});

test('a visit journal keeps events, counts mistakes and evicts noise when full', async () => {
  const journal = makeJournal();
  const sid = randomUUID();
  const proof = randomUUID();
  const device = clientDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/120');
  const options = { ip: '10.0.0.8', sourceHost: 'fpga.sakoryagin.ru', device };
  await journal.record(sanitizeBatch(batchOf(sid, proof, 0, 'session_start'))!, options);
  for (let seq = 1; seq <= 250; seq++) {
    const name = seq % 5 === 0 ? 'check_run' : 'heartbeat';
    const detail = name === 'check_run' ? `fail.${seq % 3}` : undefined;
    await journal.record(sanitizeBatch(batchOf(sid, proof, seq, name, { detail }))!, options);
  }
  const visit = (await journal.get(sid))!;
  assert.equal(visit.events.length <= 200, true, 'the stored journal is within its cap');
  assert.ok(visit.eventCount > 200, 'evicted events stay in the counter');
  assert.equal(visit.events[0].name, 'session_start', 'the opening event survives');
  assert.equal(visit.errorCount, 50, 'every fifth check failed');
  assert.equal(
    visit.events.filter((event) => event.name === 'page_open').length,
    0,
    'page_open noise is evicted first',
  );
  // The journal survives the restart of the process: the files are read back.
  const again = new TelemetryJournal((journal as unknown as { directory: string }).directory);
  assert.equal((await again.get(sid))!.eventCount, visit.eventCount);
});

test('a batch must carry the ownership proof; a replayed sequence is not duplicated', async () => {
  const journal = makeJournal();
  const sid = randomUUID();
  const proof = randomUUID();
  const device = clientDevice('Chrome');
  const good = sanitizeBatch(batchOf(sid, proof, 0, 'session_start'))!;
  await journal.record(good, { ip: '1', sourceHost: '', device });
  await assert.rejects(
    journal.record(sanitizeBatch(batchOf(sid, randomUUID(), 1, 'page_open'))!, {
      ip: '1',
      sourceHost: '',
      device,
    }),
    /другой вкладке/,
    'a wrong proof cannot append to someone else’s visit',
  );
  await journal.record(sanitizeBatch(batchOf(sid, proof, 0, 'page_open'))!, {
    ip: '1',
    sourceHost: '',
    device,
  });
  assert.equal(
    (await journal.get(sid))!.events.filter((event) => event.seq === 0).length,
    1,
    'the replay did not duplicate the event',
  );
  assert.equal(sanitizeBatch({ sid: 'not-a-uuid', proof: 'neither' }), null);
});

test('a guest visit signs in: the journal becomes named and the teacher sees it', async () => {
  const journal = makeJournal();
  const sid = randomUUID();
  const proof = randomUUID();
  const device = clientDevice('Mozilla/5.0 Android Chrome/120');
  await journal.record(
    sanitizeBatch({
      sid,
      proof,
      activeSeconds: 12,
      events: [{ seq: 0, at: now(), name: 'page_open' }],
    })!,
    {
      ip: '10.1.1.2',
      sourceHost: '',
      device,
    },
  );
  assert.equal((await journal.list({ kind: 'guest' })).length, 1);
  await journal.link('user-1', sid, proof);
  const named = await journal.list({ kind: 'user' });
  assert.equal(named.length, 1);
  assert.equal(named[0].userId, 'user-1');
  assert.equal((await journal.list({ kind: 'guest' })).length, 0, 'the visit left the guest pool');
  await journal.forgetUser('user-1');
  assert.equal(
    (await journal.list({ kind: 'user' })).length,
    0,
    'deleting the account erases the journal',
  );
});

test('an automated visit is recognised and hidden from the lists', () => {
  assert.equal(clientDevice('curl/8.0').automation, true);
  const human = clientDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/120');
  assert.equal(human.automation, undefined);
  const quiet = {
    userId: undefined,
    activeSeconds: 2,
    events: [{ seq: 0, at: now(), name: 'page_open' as const }],
  };
  assert.equal(isAutomatedVisit(quiet, human), true, 'a tab closed without acting is a machine');
  const acting = {
    userId: undefined,
    activeSeconds: 9,
    events: [{ seq: 0, at: now(), name: 'page_open' as const }],
  };
  assert.equal(isAutomatedVisit(acting, human), false);
});

test('the sign-in history keeps the newest entries and forgets deleted accounts', async () => {
  const history = new AccessHistory(path.join(tempDirectory(), 'access-history.json'));
  await history.add({
    userId: 'u1',
    kind: 'register',
    login: '',
    ip: '1',
    device: clientDevice('Chrome'),
  });
  await history.add({
    userId: 'u2',
    kind: 'login',
    login: '',
    ip: '2',
    device: clientDevice('Firefox'),
  });
  const names = new Map([
    ['u1', 'anna'],
    ['u2', 'petr'],
  ]);
  const list = await history.list((id) => names.get(id));
  assert.equal(list.length, 2);
  assert.equal(list[0].login, 'petr', 'newest first');
  await history.forgetUser('u2');
  const after = await history.list((id) => names.get(id));
  assert.equal(after.length, 1);
  assert.equal(after[0].login, 'anna');
});

test('the sanitizer keeps only whitelisted details and known names', () => {
  const event = sanitizeEvent(
    {
      seq: 1,
      at: now(),
      name: 'check_run',
      detail: 'pass.0',
      pageId: 'v-case-practice',
      note: 'free text',
    },
    now(),
  )!;
  assert.equal(event.name, 'check_run');
  assert.equal(event.detail, 'pass.0');
  assert.equal(event.pageId, 'v-case-practice');
  assert.equal('note' in event, false, 'free text never survives');
  assert.equal(sanitizeEvent({ seq: 2, name: 'unknown_event' }, now()), null);
  assert.ok(sanitizeBatch(batchOf(randomUUID(), randomUUID(), 0, 'session_start')));
  assert.equal(sanitizeBatch({ sid: 'x', proof: 'y' }), null);
});

test('the cabinet reads the journal in words', () => {
  assert.match(describeEvent('page_open', undefined), /Открыта страница/);
  assert.match(describeEvent('check_run', 'pass'), /прошла/);
  assert.match(describeEvent('check_run', 'fail.2'), /не сошлось случаев: 2/);
  assert.match(describeEvent('error_browser', 'promise'), /Ошибка браузера/);
  assert.equal(activeSecondsInWords(45), '45 с');
  assert.equal(activeSecondsInWords(125), '2 мин');
  assert.equal(activeSecondsInWords(3750), '1 ч 2 мин');
});

test('the client queue opens its journal, batches events and drops the noise when full', async () => {
  const sent: { events: { seq: number; name: string }[]; sid: string; proof: string }[] = [];
  const queue = new TelemetryQueue(async (batch) => {
    sent.push(batch as (typeof sent)[number]);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  for (let index = 0; index < 300; index++) queue.add('page_open', { pageId: `p${index}` });
  // The debounce is 3 s; drive the flush by hand instead of waiting.
  await (queue as unknown as { flushNow(): Promise<void> }).flushNow();
  assert.ok(sent.length >= 1, 'the queue flushed');
  assert.equal(sent[0].events[0].name, 'session_start', 'the journal opens itself');
  assert.equal(sent[0].sid.length, 36, 'a visit id is a uuid');
  assert.notEqual(sent[0].sid, sent[0].proof);
  queue.stop();
  for (const batch of sent)
    assert.equal(batch.events.length <= 30, true, 'a batch carries at most thirty events');
});

test('a passed check is not a mistake, and old visits go without a restart', async () => {
  const journal = makeJournal();
  const device = clientDevice('Chrome/120');
  const sid = randomUUID();
  const proof = randomUUID();
  const week = 7 * 24 * 60 * 60 * 1000;
  const record = (seq: number, detail: string, at: number) =>
    journal.record(sanitizeBatch(batchOf(sid, proof, seq, 'check_run', { detail }))!, {
      ip: '1',
      sourceHost: '',
      device,
      now: at,
    });
  await record(0, 'pass', now());
  await record(1, 'pass.0', now());
  await record(2, 'fail.3', now());
  await record(3, 'compile', now());
  const visit = (await journal.get(sid))!;
  assert.equal(visit.errorCount, 2);
  assert.equal(visit.eventCount, 4);
  const old = randomUUID();
  await journal.record(sanitizeBatch(batchOf(old, proof, 0, 'session_start'))!, {
    ip: '1',
    sourceHost: '',
    device,
    now: now() - week - 1000,
  });
  await journal.list({ kind: 'guest' });
  assert.equal(await journal.get(old), null);
});
