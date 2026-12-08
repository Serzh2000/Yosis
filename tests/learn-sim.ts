// A project against the cases of an exercise, through the real simulator: Yosys reads the
// design, Icarus runs it, the output of the top module is compared with the cases.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { Project, SimulationResult } from '../shared/types';
import { SimulationManager } from '../server/simulations';
import { validateProject, validateSimulationConfig } from '../server/validation';
import { checkLessonTrace } from '../src/lib/lessons';
import { parseVcd } from '../src/lib/vcd';
import type { Exercise } from '../src/learn/content/schema';

export async function verdicts(
  manager: SimulationManager,
  exercise: Pick<Exercise, 'config' | 'cases' | 'output'>,
  project: Project,
) {
  let result: SimulationResult = await manager.create(
    validateProject(project),
    validateSimulationConfig(exercise.config),
  );
  const deadline = Date.now() + 60_000;
  while (result.status === 'queued' || result.status === 'running') {
    assert.ok(Date.now() < deadline, `${project.name}: the simulation did not finish`);
    await delay(25);
    result = await manager.get(result.id);
  }
  assert.equal(result.status, 'success', `${project.name}: ${result.error}\n${result.logs}`);
  assert.ok(result.vcd, `${project.name}: no waveform`);
  return checkLessonTrace(exercise, parseVcd(result.vcd), result.ports ?? {});
}

/** The cases a project failed, on one line. */
export const summary = (items: Awaited<ReturnType<typeof verdicts>>) =>
  items
    .filter((item) => !item.passed)
    .map((item) => `${item.title}: expected ${item.expected}, got ${item.actual}`)
    .join('; ');
