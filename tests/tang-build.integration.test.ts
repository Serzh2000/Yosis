import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { boards, tangBoardIds, type TangBoardId } from '../shared/boards';
import type { BuildResult } from '../shared/types';
import type { PhysicalResult } from '../shared/physical';
import { BuildManager } from '../server/builds';
import { PhysicalManager, checkBitstreamTarget } from '../server/physical';
import { SyntaxManager } from '../server/syntax';
import { createWizardProject } from '../src/lib/project-wizard';

async function complete<T extends BuildResult | PhysicalResult>(
  job: T,
  manager: { get(id: string): Promise<T> },
) {
  while (job.status === 'queued' || job.status === 'running') {
    await sleep(150);
    job = await manager.get(job.id);
  }
  assert.equal(job.status, 'success', `${job.error}\n${job.logs.slice(-1800)}`);
  return job;
}

for (const board of tangBoardIds)
  test(
    `${board} routes a clock and all profile LEDs and exports the correct chip ID`,
    { timeout: 420_000 },
    async (t) => {
      const dir = await mkdtemp(path.join(tmpdir(), 'yosis-tang-build-'));
      const builds = new BuildManager(path.join(dir, 'builds'));
      const physical = new PhysicalManager(path.join(dir, 'physical'), builds);
      const restored = new PhysicalManager(physical.root, builds);
      try {
        const project = createWizardProject({
          start: board === 'tangnano4k' ? 'sv-tang-blink' : 'tang-blink',
          name: 'blink',
          top: 'blink',
          board,
        });
        const build = await complete(await builds.create(project), builds);
        assert.equal(build.board, board);
        assert.ok(build.rtl && build.technology);
        const family = boards[board].family.slice(0, 4).toLowerCase();
        assert.ok(build.logs.includes(`synth_gowin -family ${family}`));
        const config = { cstFile: 'board.cst', frequencyMHz: boards[board].clockMHz };
        if (board === 'tangnano9k')
          await assert.rejects(
            physical.create({ ...project, board: 'tangnano20k' }, build.id, config),
            /после синтеза/,
          );
        if (!(await physical.health()).bitstreamAvailable)
          return t.skip('Установите nextpnr и gowin_pack для проверки битстрима.');
        const result = await complete(await physical.create(project, build.id, config), physical);
        assert.equal(result.bitstreamAvailable, true);
        assert.ok(result.logs.includes(`synth_gowin -family ${family}`));
        const target = boards[board];
        const top = result.placed!.modules.top;
        const { settings } = top as typeof top & { settings: Record<string, string> };
        assert.equal(settings['packer.chipdb'], target.family);
        assert.equal(settings['packer.partno'], target.device);
        const pads = Object.values(top.cells).filter((c) => c.type === 'IBUF' || c.type === 'OBUF');
        assert.equal(pads.length, target.leds.length + 1);
        for (const pad of pads) assert.ok(pad.attributes.NEXTPNR_BEL);
        const { content } = await restored.artifact(result.id, 'design.fs');
        assert.equal(result.bitstreamSha256, createHash('sha256').update(content).digest('hex'));
        assert.throws(
          () => checkBitstreamTarget(content, family === 'gw2a' ? 'tangnano9k' : 'tangnano20k'),
          /Идентификатор/,
        );
        if (board === 'tangnano9k') {
          const cst = await readFile(path.join(physical.root, result.id, 'placement.cst'), 'utf8');
          assert.match(cst, /IO_PORT "clk" IO_TYPE=LVCMOS33\b/);
          assert.match(cst, /IO_PORT "led_n\[0\]" IO_TYPE=LVCMOS18\b/);
          content[1000] ^= 1;
          await writeFile(path.join(physical.root, result.id, 'design.fs'), content);
          for (const service of [physical, restored])
            await assert.rejects(service.artifact(result.id, 'design.fs'), { status: 404 });
        }
      } finally {
        await Promise.all([builds.close(), physical.close(), restored.close()]);
        assert.equal(path.dirname(path.resolve(dir)), path.resolve(tmpdir()));
        assert.match(path.basename(dir), /^yosis-tang-build-/);
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

test('syntax resolves a GW1N primitive on the selected device and keeps checks separate by board', async () => {
  const syntax = new SyntaxManager();
  try {
    const project = {
      name: 'blink',
      top: 'blink',
      files: [{ name: 'blink.v', content: 'module blink; FLASH64KZ memory(); endmodule' }],
    };
    const check = (board: TangBoardId) =>
      syntax.check('tang', { ...project, board }, new AbortController().signal);
    assert.equal((await check('tangnano9k')).error, undefined);
    assert.ok((await check('tangnano20k')).error);
  } finally {
    await syntax.close();
  }
});
