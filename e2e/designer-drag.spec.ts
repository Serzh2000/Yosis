import { expect, test, type Locator, type Page } from '@playwright/test';
import { circuitExamples } from '../shared/circuit-examples';
import type { Project } from '../shared/types';

const example = circuitExamples.find((item) => item.id === 'two-buttons-gates')!.build();
const project: Project = {
  name: 'designer-drag',
  top: 'top',
  board: 'tangnano20k',
  files: [
    { name: 'top.ysch', content: JSON.stringify(example, null, 2) },
    // The first edit may also show a pin assignment notice. It must not move the canvas.
    { name: 'board.cst', content: '' },
  ],
};

test.use({ viewport: { width: 1500, height: 950 } });

const canvas = (page: Page) => page.getByRole('group', { name: 'Конструктор логической схемы' });
const undo = (page: Page) => page.getByRole('button', { name: 'Отменить (Ctrl+Z)' });
function gate(page: Page, name: string) {
  const node = example.nodes.find((item) => item.name === name)!;
  return canvas(page).locator(`[data-node="${node.id}"]`);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('seeded')) return;
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
    sessionStorage.setItem('seeded', '1');
  }, project);
  await page.goto('/?tab=design&lang=ru');
  await expect(gate(page, 'either')).toBeVisible();
  await page.getByRole('button', { name: 'Показать всю схему (F)' }).click();
});

// Measure the same off-centre point through the browser's SVG transform, independently
// of the editor's conversion from screen coordinates to schematic coordinates.
function anchor(gate: Locator) {
  return gate.evaluate((element: SVGGElement) => {
    const matrix = element.getScreenCTM()!;
    const { x, y } = new DOMPoint(24, 18).matrixTransform(matrix);
    return { x, y, scale: matrix.a };
  });
}

function position(gate: Locator) {
  return gate.evaluate((element: SVGGElement) => {
    const { e, f } = element.transform.baseVal.getItem(0).matrix;
    return { x: e, y: f };
  });
}

async function drag(page: Page, gate: Locator, dx: number, dy: number) {
  const start = await anchor(gate);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx * start.scale, start.y + dy * start.scale, { steps: 6 });
  return start;
}

async function expectOffset(
  gate: Locator,
  start: Awaited<ReturnType<typeof anchor>>,
  dx: number,
  dy: number,
) {
  await expect
    .poll(async () => {
      const { x, y } = await anchor(gate);
      return Math.hypot(x - start.x - dx * start.scale, y - start.y - dy * start.scale);
    })
    .toBeLessThan(1.5);
}

async function expectConnected(page: Page) {
  // Both the moving and the fixed ends of the OR gate's three wires must stay on their pins.
  const gaps = await canvas(page).evaluate((svg) => {
    const measure = (from: string, to: string) => {
      const wire = svg.querySelector<SVGPathElement>(
        `.circuit-wire[aria-label*="${from} → ${to},"] .circuit-wire-line`,
      )!;
      return [from, to].map((name, end) => {
        const dot = svg.querySelector(`[aria-label^="${name}:"] .pin-bit`)!.getBoundingClientRect();
        const point = wire
          .getPointAtLength(end ? wire.getTotalLength() : 0)
          .matrixTransform(wire.getScreenCTM()!);
        return Math.hypot(point.x - dot.left - dot.width / 2, point.y - dot.top - dot.height / 2);
      });
    };
    return [
      ...measure('s1.Y', 'either.A'),
      ...measure('s2.Y', 'either.B'),
      ...measure('either.Y', 'led1.A'),
    ];
  });
  expect(Math.max(...gaps)).toBeLessThan(0.5);
}

for (const zoomOut of [0, 3]) {
  test(`drag follows the grab point and snaps only on release (${zoomOut} zoom-out steps)`, async ({
    page,
  }) => {
    const target = gate(page, 'either');
    for (let i = 0; i < zoomOut; i++)
      await page.getByRole('button', { name: 'Уменьшить масштаб (−)' }).click();
    const before = await position(target);
    const start = await drag(page, target, 73, 43);
    await expectOffset(target, start, 73, 43);
    await expectConnected(page);
    await page.mouse.up();
    await expect.poll(() => position(target)).toEqual({ x: before.x + 70, y: before.y + 40 });
    await expectOffset(target, start, 70, 40);
    await expectConnected(page);
  });
}

test('Alt on release keeps the precise offset and undo restores the original wires', async ({
  page,
}) => {
  const target = gate(page, 'either');
  const before = await position(target);
  await drag(page, target, 37, -13);
  await page.keyboard.down('Alt');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => position(target)).toEqual({ x: before.x + 37, y: before.y - 13 });
  await expectConnected(page);
  await undo(page).click();
  await expect.poll(() => position(target)).toEqual(before);
  await expectConnected(page);
});

test('a group drag is one undoable edit and persists after reload', async ({ page }) => {
  const first = gate(page, 'both');
  const second = gate(page, 'either');
  const unchanged = gate(page, 'different');
  const positions = () => Promise.all([first, second, unchanged].map(position));
  const before = await positions();
  const moved = before.map(({ x, y }, i) => (i === 2 ? { x, y } : { x: x + 60, y: y + 20 }));
  await first.click();
  await second.click({ modifiers: ['Shift'] });
  await drag(page, second, 60, 20);
  await page.mouse.up();
  await expect.poll(positions).toEqual(moved);
  await undo(page).click();
  await expect.poll(positions).toEqual(before);
  await expect(undo(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Повторить (Ctrl+Y)' }).click();
  await expect.poll(positions).toEqual(moved);
  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();
  await page.reload();
  await expect.poll(positions).toEqual(moved);
  await expect(canvas(page).locator('.circuit-wire')).toHaveCount(example.wires.length);
  await expectConnected(page);
});

test('clicking a member of a group keeps the clicked gate for the next drag', async ({ page }) => {
  const first = gate(page, 'both');
  const second = gate(page, 'either');
  await first.click();
  await second.click({ modifiers: ['Shift'] });
  await expect(canvas(page).locator('.circuit-node.selected')).toHaveCount(2);
  await second.click();
  await expect(second).toHaveClass(/selected/);
  await expect(first).not.toHaveClass(/selected/);
  await expect(undo(page)).toBeDisabled();
});

test('Space-drag from a gate pans the sheet without changing the project', async ({ page }) => {
  const target = gate(page, 'both');
  const before = await position(target);
  await canvas(page).focus();
  await page.keyboard.down('Space');
  const start = await drag(page, target, 60, 30);
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expectOffset(target, start, 60, 30);
  await expect.poll(() => position(target)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
});

for (const cancel of ['Escape', 'lostpointercapture']) {
  test(`${cancel} discards the preview even if the pointer keeps moving`, async ({ page }) => {
    const target = gate(page, 'either');
    const before = await position(target);
    const start = await drag(page, target, 60, 30);
    await expect.poll(() => position(target)).not.toEqual(before);
    if (cancel === 'Escape') {
      await page.keyboard.press('Escape');
    } else {
      // Interrupt the real mouse capture, then let the browser deliver lostpointercapture.
      await canvas(page).evaluate((element: SVGSVGElement) => {
        element.addEventListener(
          'pointermove',
          (event) => {
            if (event.target instanceof Element)
              event.target.releasePointerCapture(event.pointerId);
          },
          { once: true },
        );
      });
      await page.mouse.move(start.x + 80, start.y + 20);
    }
    await page.mouse.move(start.x + 110, start.y + 50);
    await page.mouse.up();
    await expect.poll(() => position(target)).toEqual(before);
    await expect(undo(page)).toBeDisabled();
  });
}

test('release uses the final coordinates even when the last pointermove was earlier', async ({
  page,
  context,
}) => {
  const target = gate(page, 'either');
  const before = await position(target);
  const cdp = await context.newCDPSession(page);
  const start = await drag(page, target, 20, 20);
  // page.mouse.up() always reuses the last mousemove position.
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    button: 'left',
    buttons: 0,
    clickCount: 1,
    x: start.x + 80 * start.scale,
    y: start.y + 50 * start.scale,
  });
  await cdp.detach();
  await expect.poll(() => position(target)).toEqual({ x: before.x + 80, y: before.y + 50 });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a second finger cancels the move for pinch zoom, then one finger can drag again', async ({
    page,
    context,
  }) => {
    const target = gate(page, 'either');
    const before = await position(target);
    const cdp = await context.newCDPSession(page);
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: [number, number][] = [],
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const move = async () => {
      const { x, y, scale } = await anchor(target);
      await touch('touchStart', [[x, y]]);
      const at: [number, number] = [x + 50 * scale, y + 30 * scale];
      await touch('touchMove', [at]);
      await expect.poll(() => position(target)).not.toEqual(before);
      return { x, y, scale, at };
    };
    const { x, y, scale, at } = await move();
    await touch('touchStart', [at, [x + 90, y]]);
    await touch('touchMove', [
      [x - 20, y],
      [x + 120, y],
    ]);
    await touch('touchEnd');
    await expect.poll(async () => (await anchor(target)).scale).toBeGreaterThan(scale);
    await expect.poll(() => position(target)).toEqual(before);
    await expect(undo(page)).toBeDisabled();
    await move();
    await touch('touchEnd');
    await cdp.detach();
    await expect.poll(() => position(target)).toEqual({ x: before.x + 50, y: before.y + 30 });
    await expectConnected(page);
  });
});
