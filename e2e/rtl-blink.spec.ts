import { expect, test, type Page } from '@playwright/test';
import type { Project } from '../shared/types';
import { blink } from '../tests/fixtures/blink';
import { inspectSchematic } from './rtl-geometry';

// Inspect the actual SVG polylines. A perpendicular crossing is fine, but two
// separate constants must never share a horizontal or vertical stretch of wire.
function segments(path: string) {
  const points = [...path.matchAll(/[ML]([-.\d]+),([-.\d]+)/g)].map(([, x, y]) => [+x, +y]);
  expect(points.length).toBeGreaterThan(1);
  return points.slice(1).map(([x, y], i) => {
    const [x0, y0] = points[i];
    const horizontal = y0 === y;
    const range = horizontal ? [x0, x] : [y0, y];
    return { horizontal, line: horizontal ? y : x, lo: Math.min(...range), hi: Math.max(...range) };
  });
}

async function synthesize(page: Page, top: string, content: string) {
  const project: Project = {
    name: top,
    board: 'tangnano20k',
    top,
    files: [{ name: 'top.v', content }],
  };
  await page.addInitScript((value) => {
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=rtl');
  await page.getByRole('button', { name: 'Синтезировать проект', exact: true }).click();
  const canvas = page.getByRole('group', { name: 'Схема модуля ' + top, exact: true });
  await expect(canvas).toBeVisible({ timeout: 90_000 });
  return canvas;
}

test('blink keeps the threshold, increment and six LED lanes distinct in both RTL views', async ({
  page,
}, testInfo) => {
  const canvas = await synthesize(page, 'blink', blink);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(canvas.locator('.schematic-node[data-cell]')).toHaveCount(5);
  await expect(canvas.locator('.schematic-edge')).toHaveCount(12);
  const constants = canvas.locator('.schematic-node.kind-constant');
  await expect(constants).toHaveCount(2);

  const routes = [];
  for (const [value, type] of [
    ['13 499 999', '$eq'],
    ['1', '$add'],
  ]) {
    const constant = constants.filter({ has: page.getByText(value, { exact: true }) });
    const source = await constant.locator('[data-port]').getAttribute('data-port');
    const cell = canvas.locator('.schematic-node[aria-label$=", ' + type + '"]');
    const target = await cell.locator('[data-port$="/p:B"]').getAttribute('data-port');
    const wire = canvas.locator('.schematic-edge[data-target-port="' + target + '"]');
    await expect(wire).toHaveCount(1);
    await expect(wire).toHaveAttribute('data-source-port', source!);
    const path = await wire.locator('.schematic-edge-line').getAttribute('d');
    routes.push(segments(path!));
  }
  for (const a of routes[0]) {
    for (const b of routes[1]) {
      if (a.horizontal === b.horizontal && a.line === b.line)
        expect(Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo)).toBeLessThanOrEqual(0);
    }
  }
  await expect(
    canvas.locator('.schematic-edge[data-target-port="port:led/p:led"]'),
  ).toHaveAttribute('data-bus-slice', 'Y → led[5:0] (×6)');
  await expect(
    canvas.locator('.schematic-edge-labels').getByText('×6', { exact: true }),
  ).toBeVisible();

  async function checkFit(view: string) {
    await expect(canvas).toHaveAttribute('data-fit', 'true');
    await expect.poll(async () => (await page.evaluate(inspectSchematic)).issues).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(view + '.png') });
  }
  await checkFit('editor');
  await button('На весь экран').click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await checkFit('fullscreen');
  await button('Уменьшить').click();
  await expect(canvas).toHaveAttribute('data-fit', 'false');
  await button('Показать всю схему').click();
  await checkFit('fit');
});

test('blink refits after rotation and reopening presentation on a narrow screen', async ({
  page,
}, testInfo) => {
  const canvas = await synthesize(page, 'blink', blink);
  const enter = page.getByRole('button', { name: 'На весь экран', exact: true });
  const leave = page.getByRole('button', { name: 'Выйти из полноэкранного режима', exact: true });
  const portrait = { width: 390, height: 844 };
  const landscape = { width: portrait.height, height: portrait.width };
  const drawing = canvas.locator(':scope > g');
  const initial = await page.evaluate(inspectSchematic);

  async function checkPresentation(name: string) {
    await expect(leave).toBeInViewport({ ratio: 1 });
    await expect(canvas).toHaveAttribute('data-fit', 'true');
    await expect.poll(() => canvas.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
    await expect.poll(() => page.evaluate(inspectSchematic)).toEqual({ ...initial, issues: [] });
    await page.screenshot({ path: testInfo.outputPath(name + '.png') });
    return drawing.getAttribute('transform');
  }

  await page.setViewportSize(portrait);
  await enter.click();
  const portraitView = await checkPresentation('portrait');
  await page.setViewportSize(landscape);
  await expect(drawing).not.toHaveAttribute('transform', portraitView!);
  const landscapeView = await checkPresentation('landscape');
  await page.getByRole('button', { name: 'Увеличить', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-fit', 'false');
  await page.keyboard.press('Escape');
  await expect(enter).toBeVisible();
  await enter.click();
  await expect(drawing).toHaveAttribute('transform', landscapeView!);
  await checkPresentation('reopened');
  await page.setViewportSize(portrait);
  await expect(drawing).toHaveAttribute('transform', portraitView!);
  await checkPresentation('portrait-again');
});

test('independent bits use separate numbered pins at both ends of a vector', async ({
  page,
}, testInfo) => {
  const canvas = await synthesize(
    page,
    'lanes',
    'module lanes(input [2:0] a, output [2:0] y); assign y = ~a; endmodule',
  );
  await expect(canvas.locator('.rtl-not')).toHaveCount(3);
  const connectors = canvas.locator('.kind-bus');
  await expect(connectors).toHaveCount(2);
  for (const node of await connectors.all()) {
    await expect(node.locator('text')).toHaveText(['[2]', '[1]', '[0]']);
    await expect(node.locator('[data-port]')).toHaveCount(4);
  }
  await expect(canvas.locator('.schematic-junctions circle')).toHaveCount(0);
  const wires = await canvas
    .locator('.schematic-edge')
    .evaluateAll((elements) =>
      elements.map((wire) => [
        wire.getAttribute('data-source-port'),
        wire.getAttribute('data-target-port'),
      ]),
    );
  expect(wires).toHaveLength(8);
  for (const side of [0, 1]) expect(new Set(wires.map((wire) => wire[side])).size).toBe(8);
  expect((await page.evaluate(inspectSchematic)).issues).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('lanes.png') });
});

test('a tri-state pad and its readback show a single branch without a return loop', async ({
  page,
}, testInfo) => {
  const canvas = await synthesize(
    page,
    'readback',
    "module readback(input oe, d, inout pad, output q); assign pad = oe ? d : 1'bz; assign q = pad; endmodule",
  );
  const output = canvas.locator('.rtl-mux [data-port$="/p:Y"]');
  const driver = await output.getAttribute('data-port');
  for (const port of ['pad', 'q']) {
    const wire = canvas.locator(`[data-target-port="port:${port}/p:${port}"]`);
    await expect(wire).toHaveCount(1);
    await expect(wire).toHaveAttribute('data-source-port', driver!);
  }
  await expect(canvas.locator('.schematic-junctions circle')).toHaveCount(1);
  await expect(canvas.locator('[data-source-port="port:pad/p:pad"]')).toHaveCount(0);
  expect((await page.evaluate(inspectSchematic)).issues).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('readback.png') });
});
