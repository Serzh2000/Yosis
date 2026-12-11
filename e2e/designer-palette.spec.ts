import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyCircuit } from '../shared/schematic';
import type { Project } from '../shared/types';
import type { Point } from '../src/lib/circuit-geometry';

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });

// Chromium sometimes reports 0.9999996 for an unclipped, scaled SVG path.
const fullyVisible = { ratio: 0.9999 };

async function openDesigner(page: Page) {
  const project: Project = {
    name: 'palette',
    board: 'tangnano20k',
    top: 'top',
    files: [{ name: 'top.ysch', content: JSON.stringify(emptyCircuit(), null, 2) }],
  };
  await page.addInitScript((value) => {
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=design&lang=ru');
  const canvas = page.getByRole('group', { name: 'Конструктор логической схемы' });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const palette = page.locator('.circuit-palette');
  return {
    canvas,
    palette,
    and: palette.getByRole('button', { name: 'И (AND)', exact: true }),
    nodes: canvas.locator('.circuit-node'),
    preview: canvas.locator('.circuit-placement'),
    button: (name: string) =>
      page.locator('.circuit-toolbar').getByRole('button', { name, exact: true }),
  };
}

async function pointOn(locator: Locator, x = 0.5, y = 0.5): Promise<Point> {
  const box = (await locator.boundingBox())!;
  return { x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) };
}

// Use the symbol itself. The selection outline also includes the name and diagnostics.
async function expectPlacement(element: Locator, point: Point) {
  const body = element.locator('.cs-body');
  await expect(body).toBeInViewport(fullyVisible);
  const center = await pointOn(body);
  const scale = await body.evaluate((el) => (el as SVGGraphicsElement).getScreenCTM()!.a);
  // The ten-unit grid allows a half-step in either direction, plus pixel rounding.
  expect(Math.abs(center.x - point.x)).toBeLessThanOrEqual(5 * scale + 1);
  expect(Math.abs(center.y - point.y)).toBeLessThanOrEqual(5 * scale + 1);
}

test('palette drag previews and drops at the pointer on an empty canvas and after zoom', async ({
  page,
}) => {
  const { canvas, and, nodes, preview, button } = await openDesigner(page);
  const drop = async (point: Point, count: number) => {
    await and.hover();
    await page.mouse.down();
    await page.mouse.move(point.x, point.y, { steps: 12 });
    await expectPlacement(preview, point);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect(nodes).toHaveCount(count);
    await expectPlacement(nodes.last(), point);
  };
  await drop(await pointOn(canvas, 0.4, 0.32), 1);
  const first = await nodes.first().getAttribute('transform');
  const zoom = page.locator('.circuit-toolbar output');
  const initial = await zoom.innerText();
  await button('Увеличить масштаб (+)').click();
  await expect(zoom).not.toHaveText(initial);
  await drop(await pointOn(canvas, 0.6, 0.66), 2);
  await expect(nodes.first()).toHaveAttribute('transform', first!);
});

test('cancelling a palette drag does not add a block or consume the next click', async ({
  page,
}) => {
  const { canvas, and, nodes, preview, button } = await openDesigner(page);
  const point = await pointOn(canvas);
  await and.hover();
  await page.mouse.down();
  await page.mouse.move(point.x, point.y, { steps: 8 });
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await page.mouse.up();
  await expect(nodes).toHaveCount(0);
  await expect(button('Отменить (Ctrl+Z)')).toBeDisabled();
  await and.click();
  await expect(nodes).toHaveCount(1);
});

async function expectClearLayout(canvas: Locator) {
  const issues = await canvas.evaluate((svg) => {
    const bounds = svg.getBoundingClientRect();
    const panels = [...document.querySelectorAll('.circuit-palette,.circuit-inspector')].map((el) =>
      el.getBoundingClientRect(),
    );
    const boxes = [...svg.querySelectorAll('.circuit-node')].map((node) => {
      const parts = [
        ...node.querySelectorAll('.cs-body, .cs-bubble, .pin-bit, .pin-bus, .node-marker, text'),
      ].map((el) => el.getBoundingClientRect());
      return {
        left: Math.min(...parts.map((b) => b.left)),
        right: Math.max(...parts.map((b) => b.right)),
        top: Math.min(...parts.map((b) => b.top)),
        bottom: Math.max(...parts.map((b) => b.bottom)),
      };
    });
    return boxes.filter(
      (a, i) =>
        a.left < bounds.left ||
        a.top < bounds.top ||
        a.right > bounds.right ||
        a.bottom > bounds.bottom ||
        [...panels, ...boxes.slice(0, i)].some(
          (b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        ),
    );
  });
  expect(issues).toEqual([]);
}

test('clicking six gates keeps every symbol visible, separate and accessible beside panels', async ({
  page,
}) => {
  const { canvas, and, nodes } = await openDesigner(page);
  for (let i = 1; i <= 6; i++) {
    await and.click();
    await expect(nodes).toHaveCount(i);
  }
  await page.mouse.move(0, 0);
  await expectClearLayout(canvas);
});

test('clicks place a signal path left to right even if the output is added first', async ({
  page,
}) => {
  const { canvas, palette, nodes } = await openDesigner(page);
  for (const name of ['Выход', 'Вход', 'НЕ (NOT)']) {
    await palette.getByRole('button', { name, exact: true }).click();
  }
  await expect(nodes).toHaveCount(3);
  await page.mouse.move(0, 0);
  await expectClearLayout(canvas);
  const [out, input, gate] = await Promise.all(
    [0, 1, 2].map((i) => pointOn(nodes.nth(i).locator('.cs-body'))),
  );
  expect(input.x).toBeLessThan(gate.x);
  expect(gate.x).toBeLessThan(out.x);
  expect(input.y).toBe(gate.y);
  expect(out.y).toBe(gate.y);
});

test('click placement respects a manually panned and zoomed view', async ({ page }) => {
  const { canvas, and, nodes, button } = await openDesigner(page);
  await and.click();
  await button('Увеличить масштаб (+)').click();
  const first = nodes.first().locator('.cs-body');
  const before = await pointOn(first);
  const start = await pointOn(canvas, 0.56, 0.24);
  await canvas.focus();
  await page.keyboard.down('Space');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 280, start.y + 80, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const moved = await pointOn(first);
  expect(moved).toEqual({ x: before.x - 280, y: before.y + 80 });
  const zoom = page.locator('.circuit-toolbar output');
  const scale = await zoom.innerText();
  await and.click();
  await expect(nodes).toHaveCount(2);
  await expect(zoom).toHaveText(scale);
  expect(await pointOn(first)).toEqual(moved);
  await expectClearLayout(canvas);
});

test('a crowded canvas grows to accommodate mixed gate and port sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  const { canvas, palette, nodes } = await openDesigner(page);
  const names = ['И (AND)', 'НЕ (NOT)', 'Вход', 'Выход', 'Константа', 'ИЛИ (OR)'];
  for (let i = 0; i < 24; i++) {
    await palette.getByRole('button', { name: names[i % names.length], exact: true }).click();
    await expect(nodes).toHaveCount(i + 1);
  }
  await page.mouse.move(0, 0);
  await expectClearLayout(canvas);
});

test('folding properties preserves the form, leaves the camera alone and stays folded on selection', async ({
  page,
}) => {
  await page.setViewportSize({ width: 970, height: 1021 });
  const { canvas, and, palette, nodes, button } = await openDesigner(page);
  await palette.getByRole('button', { name: 'Константа', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Свойства и проверка схемы' });
  const close = page.getByRole('button', { name: 'Свернуть свойства' });
  const reopen = page.getByRole('button', { name: 'Развернуть свойства' });
  const name = pane.getByLabel('Имя в схеме и в Verilog');
  const before = await pointOn(nodes.first().locator('.cs-body'));
  await expect(pane).toBeVisible();
  await name.fill('my_value');
  await close.click();
  await expect(pane).toBeHidden();
  await expect(reopen).toHaveAttribute('aria-expanded', 'false');
  await expect(button('Свойства и проблемы')).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toBeFocused();
  expect(await pointOn(nodes.first().locator('.cs-body'))).toEqual(before);
  await reopen.click();
  await expect(name).toHaveValue('my_value');
  await expect(pane.getByRole('button', { name: 'Применить' })).toBeEnabled();
  await close.click();
  await canvas.press('Escape');
  await and.click();
  await expect(nodes).toHaveCount(2);
  await expect(pane).toBeHidden();
  await button('Свойства и проблемы').click();
  await expect(name).toHaveValue('and1');
  await expect(close).toHaveAttribute('aria-expanded', 'true');
});

test('undoing the first placement releases selection and redo restores the gate', async ({
  page,
}) => {
  const { canvas, and, nodes, button } = await openDesigner(page);
  await and.click();
  await expect(nodes).toHaveCount(1);
  const original = await nodes.first().getAttribute('transform');
  const remove = button('Удалить (Delete)');
  await expect(remove).toBeEnabled();
  await canvas.press('Control+z');
  await expect(nodes).toHaveCount(0);
  await expect(remove).toBeDisabled();
  await canvas.press('Control+y');
  await expect(nodes).toHaveCount(1);
  await expect(nodes.first()).toHaveAttribute('transform', original!);
  await expect(nodes.first()).toBeInViewport(fullyVisible);
});

test.describe('phone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'light',
  });

  test('the library still has room for a touch target in landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const { palette, and, nodes, button } = await openDesigner(page);
    await button('Библиотека элементов').tap();
    await and.scrollIntoViewIfNeeded();
    await expect(and).toBeInViewport(fullyVisible);
    await and.tap();
    await expect(palette).toBeHidden();
    await expect(nodes).toHaveCount(1);
    await expect(nodes.first()).toBeInViewport(fullyVisible);
  });

  test('properties can be folded from the scrolled sheet and restored on the phone', async ({
    page,
  }) => {
    const { and, button } = await openDesigner(page);
    await button('Библиотека элементов').tap();
    await and.tap();
    await button('Свойства и проблемы').tap();
    const pane = page.locator('.circuit-inspector');
    await pane.getByRole('button', { name: 'Удалить элемент' }).scrollIntoViewIfNeeded();
    const close = page.getByRole('button', { name: 'Свернуть свойства' });
    await expect(close).toBeInViewport(fullyVisible);
    await close.tap();
    await expect(pane).toBeHidden();
    await page.getByRole('button', { name: 'Развернуть свойства' }).tap();
    await expect(pane).toBeVisible();
    await expect(close).toBeInViewport(fullyVisible);
  });

  test('tap to add, then drag a second gate by its grip with a finger', async ({
    page,
    context,
  }) => {
    const { canvas, palette, and, nodes, preview, button } = await openDesigner(page);
    const library = button('Библиотека элементов');
    await library.tap();
    await and.tap();
    await expect(palette).toBeHidden();
    await expect(nodes).toHaveCount(1);
    await expect(nodes.first()).toBeInViewport(fullyVisible);

    const inspector = page.locator('.circuit-inspector');
    await button('Свойства и проблемы').tap();
    await expect(inspector).toBeVisible();
    await library.tap();
    await expect(inspector).toBeHidden();
    await expect(palette).toBeVisible();
    const grip = and.locator('.palette-grip');
    await grip.scrollIntoViewIfNeeded();
    const start = await pointOn(grip);
    const target = await pointOn(canvas, 0.36, 0.22);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    for (let i = 1; i <= 8; i++) {
      const x = start.x + ((target.x - start.x) * i) / 8;
      const y = start.y + ((target.y - start.y) * i) / 8;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    }
    await expectPlacement(preview, target);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await expect(palette).toBeHidden();
    await expect(preview).toHaveCount(0);
    await expect(nodes).toHaveCount(2);
    await expectPlacement(nodes.last(), target);
  });
});
