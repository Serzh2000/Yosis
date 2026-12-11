// Real input for visual checks. Run with node --import tsx scripts/rtl-visual-inputs.ts
// Append --corpus for blink and the integration-test designs, --force to bypass the cache.
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runYosys, version, type Tree } from '@yowasp/yosys';
import { projectHash } from '../server/validation';
// @ts-expect-error The runner helpers are plain JavaScript modules.
import { compatibleProject, sourceCommands, usesSystemVerilog } from '../server/verilog-compat.mjs';
// @ts-expect-error The runner helpers are plain JavaScript modules.
import { slangThreads } from '../server/slang-threads.mjs';
import type { Project, YosysNetlist } from '../shared/types';
import { examples } from '../src/lib/examples';
import { blink } from '../tests/fixtures/blink';
import { corpus } from '../tests/rtl-gowin-corpus';

const out = path.resolve('playwright-output/rtl-inputs');

const designs = [{ id: 'blink', top: 'blink', src: blink }, ...corpus];
const cases: Array<{ id: string; project: Project }> = designs.map(({ id, top, src }) => ({
  id: id === 'blink' ? id : `corpus-${id}`,
  project: {
    name: id,
    board: 'tangnano20k',
    top,
    files: typeof src === 'string' ? [{ name: 'top.v', content: src }] : src,
  },
}));
if (!process.argv.includes('--corpus'))
  for (const example of examples)
    cases.push({ id: `example-${example.id}`, project: example.project });

// The build and prepareSimulation workers both exit after one design. Keep one WASM
// instance for the whole visual suite instead. When changing server/yosys-runner.mjs,
// mirror virtualSources, GOWIN_LIBRARY and handle()'s rtl.ys → rtl-fine.json passes
// here, then regenerate with --force. The JSON round trip affects IDs and port order.
async function synthesize(input: Project): Promise<YosysNetlist> {
  const project: Project = compatibleProject(input, () => {});
  const files: Tree = Object.create(null);
  for (const file of project.files) {
    const parts = file.name.split('/');
    const name = parts.pop()!;
    let directory = files;
    for (const part of parts) directory = (directory[part] ??= Object.create(null)) as Tree;
    directory[name] = file.content;
  }
  const threads = usesSystemVerilog(project) ? await slangThreads(runYosys) : '';
  files['rtl.ys'] = [
    ...(project.board === 'tangnano20k'
      ? ['read_verilog -lib +/gowin/cells_sim.v +/gowin/cells_xtra_gw2a.v']
      : []),
    ...sourceCommands(project, threads),
    `hierarchy -check -top ${project.top} -purge_lib`,
    'proc',
    'techmap -map +/techmap.v t:$bmux t:$bwmux t:$demux',
    'opt',
    'write_json rtl.json',
  ].join('\n');
  const fine = [
    'read_json rtl.json',
    ...['$and', '$or', '$xor', '$xnor', '$not'].map(
      (type) => `simplemap t:${type} r:Y_WIDTH<=8 %i`,
    ),
    'memory_collect',
    'opt_clean',
    'write_json rtl-fine.json',
  ].join('; ');
  const options = { stdout: () => {}, decodeASCII: true, fetchProgress: () => {} };
  const rtl = await runYosys(['-T', '-s', 'rtl.ys'], files, options);
  assert.ok(rtl?.['rtl.json']);
  const result = await runYosys(['-T', '-p', fine], { 'rtl.json': rtl['rtl.json'] }, options);
  const data = result?.['rtl-fine.json'];
  assert.ok(typeof data === 'string' || data instanceof Uint8Array);
  return JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
}

await mkdir(out, { recursive: true });
const force = process.argv.includes('--force');
let count = 0;
let cached = 0;
for (const { id, project } of cases) {
  const file = path.join(out, `${id}.json`);
  const hash = projectHash(project);
  const previous = force ? null : await readFile(file, 'utf8').then(JSON.parse, () => null);
  if (
    previous?.hash === hash &&
    previous.version === version &&
    previous.rtl?.modules[project.top]
  ) {
    cached++;
  } else {
    const rtl = await synthesize(project);
    assert.ok(rtl.modules[project.top], `${id}: missing top ${project.top}`);
    const data = { top: project.top, name: project.name, hash, version, rtl };
    await writeFile(file + '.tmp', JSON.stringify(data));
    await rename(file + '.tmp', file);
  }
  count++;
  if (count % 25 === 0 || count === designs.length || count === cases.length)
    console.log(`${count}/${cases.length} RTL designs ready (${cached} cached), last: ${id}`);
}
