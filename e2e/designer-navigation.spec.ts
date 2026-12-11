import { expect, test, type Locator, type Page } from '@playwright/test';
import { circuitExamples } from '../shared/circuit-examples';
import type { Project } from '../shared/types';

const project: Project = {
  name: 'designer-navigation',
  board: 'tangnano20k',
  top: 'top',
  files: [
    {
      name: 'top.ysch',
      content: JSON.stringify(circuitExamples.find((item) => item.id === 'button-led')!.build()),
    },
  ],
};

test.use({ viewport: { width: 1500, height: 950 } });
const canvas = (page: Page) => page.getByRole('group', { name: 'Конструктор логической схемы' });
const button = (page: Page) => canvas(page).getByRole('button', { name: /^Элемент s1:/ });
const pin = (page: Page) => canvas(page).getByRole('button', { name: /^s1\.Y:/ });
const undo = (page: Page) => page.getByRole('button', { name: 'Отменить (Ctrl+Z)' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (value) => localStorage.setItem('yosis.current.v1', JSON.stringify(value)),
    project,
  );
  await page.goto('/?tab=design&lang=ru');
  await expect(button(page)).toBeVisible();
  await page.getByRole('button', { name: 'Показать всю схему (F)' }).click();
  await canvas(page).focus();
});

async function center(element: Locator) {
  const box = (await element.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function view(page: Page) {
  return canvas(page)
    .locator('.circuit-node')
    .first()
    .locator('..')
    .evaluate((sheet: SVGGElement) => {
      const matrix = sheet.getScreenCTM()!;
      return { x: matrix.e, y: matrix.f, scale: matrix.a };
    });
}

test('dragging empty paper pans without dropping the selection, a click clears it', async ({
  page,
}) => {
  await button(page).click();
  const start = await center(button(page));
  const from = { x: start.x, y: start.y - 140 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 72, from.y + 38, { steps: 5 });
  await page.mouse.up();
  const end = await center(button(page));
  expect(end.x - start.x).toBeCloseTo(72, 0);
  expect(end.y - start.y).toBeCloseTo(38, 0);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(from.x, from.y);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(undo(page)).toBeDisabled();
});

test('Shift-drag selects a rectangle without moving the sheet', async ({ page }) => {
  const before = await view(page);
  const first = await center(button(page));
  const last = await center(canvas(page).getByRole('button', { name: /^Элемент led0:/ }));
  await page.keyboard.down('Shift');
  await page.mouse.move(first.x - 120, first.y - 115);
  await page.mouse.down();
  await page.mouse.move(last.x + 120, last.y + 115, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(canvas(page).locator('.circuit-node.selected')).toHaveCount(2);
  expect(await view(page)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
});

test('middle drag from a pin pans, wheel zoom keeps the pin under the cursor', async ({ page }) => {
  const from = await center(pin(page));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(from.x + 55, from.y - 35, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const before = await view(page);
  const at = await center(pin(page));
  expect(at.x - from.x).toBeCloseTo(55, 0);
  expect(at.y - from.y).toBeCloseTo(-35, 0);
  await page.mouse.wheel(0, -125);
  await expect.poll(async () => (await view(page)).scale).toBeGreaterThan(before.scale);
  const after = await center(pin(page));
  expect(Math.hypot(after.x - at.x, after.y - at.y)).toBeLessThan(1.5);
  await expect(canvas(page).locator('.circuit-terminal.pending, .wire-ghost')).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();
});

test('physical WASD and M move the view in both keyboard layouts', async ({ page }) => {
  async function move(code: string, key: string, axis: 'x' | 'y', direction: number) {
    const before = await view(page);
    // The same physical keys emit Cyrillic characters with the Russian layout active.
    await canvas(page).dispatchEvent('keydown', { key, code });
    try {
      await expect
        .poll(async () => ((await view(page))[axis] - before[axis]) * direction, {
          intervals: [16, 32, 50],
        })
        .toBeGreaterThan(0);
    } finally {
      await canvas(page).dispatchEvent('keyup', { key, code });
    }
  }
  await move('KeyW', 'ц', 'y', 1);
  await move('KeyS', 's', 'y', -1);
  await move('KeyA', 'ф', 'x', 1);
  await move('KeyD', 'd', 'x', -1);
  await move('KeyM', 'ь', 'x', -1);
  await expect(undo(page)).toBeDisabled();
});

test('navigation from the designer tab gives the canvas focus so F returns home', async ({
  page,
}) => {
  const home = await view(page);
  await page.locator('#tab-design').press('d');
  await expect(canvas(page)).toBeFocused();
  await expect.poll(async () => (await view(page)).x).toBeLessThan(home.x);
  await page.keyboard.press('f');
  await expect.poll(() => view(page)).toEqual(home);
});

test('holding two keys pans continuously until focus leaves the canvas', async ({ page }) => {
  const before = await view(page);
  await page.keyboard.down('w');
  await page.keyboard.down('d');
  await expect
    .poll(async () => {
      const now = await view(page);
      return Math.min(before.x - now.x, now.y - before.y);
    })
    .toBeGreaterThan(60);
  await page.getByRole('searchbox', { name: 'Найти элемент по имени' }).focus();
  const after = await view(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(await view(page)).toEqual(after);
  await page.keyboard.up('d');
  await page.keyboard.up('w');
  await expect(undo(page)).toBeDisabled();
});

test('typing navigation keys edits search, Shift+M mirrors only the selected symbol', async ({
  page,
}) => {
  await button(page).click();
  const field = page.getByRole('searchbox', { name: 'Найти элемент по имени' });
  const before = await view(page);
  await field.pressSequentially('wasdm', { delay: 35 });
  await expect(field).toHaveValue('wasdm');
  expect(await view(page)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
  await canvas(page).focus();
  await page.keyboard.down('m');
  await expect.poll(async () => (await view(page)).x).toBeLessThan(before.x);
  await page.keyboard.up('m');
  await expect(undo(page)).toBeDisabled();
  expect((await center(pin(page))).x).toBeGreaterThan((await center(button(page))).x);
  await page.keyboard.press('Shift+m');
  await expect(undo(page)).toBeEnabled();
  expect((await center(pin(page))).x).toBeLessThan((await center(button(page))).x);
});
