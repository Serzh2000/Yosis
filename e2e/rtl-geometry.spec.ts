import { expect, test } from '@playwright/test';
import { inspectSchematic } from './rtl-geometry';

test('the RTL audit distinguishes crossings, fan-out and unrelated shared segments', async ({
  page,
}) => {
  // An independent control for the audit itself. The paths are hand drawn, without ELK.
  await page.setContent(`
    <svg class="schematic-canvas" width="550" height="330">
      <g transform="translate(10 10) scale(1.25)">
        <circle data-port="a" cx="20" cy="80" r="2"/>
        <circle data-port="b" cx="360" cy="80" r="2"/>
        <circle data-port="c" cx="140" cy="20" r="2"/>
        <circle data-port="d" cx="140" cy="200" r="2"/>
        <circle data-port="e" cx="300" cy="180" r="2"/>
        <g class="schematic-edge" data-edge="data" data-source-port="a" data-target-port="b">
          <path class="schematic-edge-line" d="M20,80 L360,80"/>
        </g>
        <g class="schematic-edge" data-edge="fan" data-source-port="a" data-target-port="e">
          <path class="schematic-edge-line" d="M20,80 L80,80 L80,180 L300,180"/>
        </g>
        <g class="schematic-edge" data-edge="clk" data-source-port="c" data-target-port="d">
          <path class="schematic-edge-line" d="M140,20 L140,200"/>
        </g>
        <text x="210" y="55">D[24:0]</text>
        <text x="210" y="140">clk</text>
      </g>
    </svg>
  `);
  expect(await page.evaluate(inspectSchematic)).toEqual({ labels: 2, wires: 3, issues: [] });
  const clock = page.locator('[data-edge="clk"] path');
  await clock.evaluate((path) =>
    path.setAttribute('d', 'M140,20 L140,80 L190,80 L190,200 L140,200'),
  );
  expect((await page.evaluate(inspectSchematic)).issues).toEqual(['shared wire: data / clk']);

  await clock.evaluate((path) => path.setAttribute('d', 'M140,20 L140,190'));
  await page.locator('text').evaluateAll((labels) => {
    for (const label of labels) label.setAttribute('y', '83');
  });
  expect((await page.evaluate(inspectSchematic)).issues).toEqual(
    expect.arrayContaining([
      'detached target port: d on clk',
      'overlap: D[24:0] / clk',
      'wire crosses: D[24:0]',
      'wire crosses: clk',
    ]),
  );
});
