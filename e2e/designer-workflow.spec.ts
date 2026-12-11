import { test, expect, type Page, type Locator } from '@playwright/test';
import { emptyCircuit, newLibraryNode } from '../shared/schematic';
import type { Project } from '../shared/types';

test.use({ viewport: { width: 1520, height: 940 } });
async function open(page: Page) {
  const doc = emptyCircuit();
  for (const [kind, name, x, y] of [
    ['input', 'a', 0, 40],
    ['input', 'b', 0, 190],
    ['and', 'gate', 240, 100],
    ['output', 'y', 470, 110],
  ] as const) {
    doc.nodes.push({ ...newLibraryNode(doc, kind), name, x, y });
  }
  const project: Project = {
    name: 'edit',
    board: 'tangnano20k',
    top: 'top',
    files: [{ name: 'top.ysch', content: JSON.stringify(doc, null, 2) }],
  };
  await page.addInitScript(
    (value) => localStorage.setItem('yosis.current.v1', JSON.stringify(value)),
    project,
  );
  await page.goto('/?tab=design&lang=ru');
  const canvas = page.locator('.circuit-canvas > svg');
  const pin = (key: string) => canvas.locator('[data-pin="' + key + '"] .pin-bit');
  const node = (id: string) => canvas.locator('[data-node="' + id + '"]');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(node('n4')).toBeInViewport();
  return {
    canvas,
    pin,
    node,
    button,
    wires: canvas.locator('.circuit-wire'),
    ghost: canvas.locator('.wire-ghost'),
  };
}

async function middle(element: Locator) {
  const box = (await element.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function pull(page: Page, from: Locator, to: Locator) {
  const [a, b] = await Promise.all([middle(from), middle(to)]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
}

test('wire in either direction, reject a short, and compile a complete AND circuit', async ({
  page,
}) => {
  const { pin, canvas, ghost, wires, button } = await open(page);
  await pull(page, pin('n3.A'), pin('n1.Y'));
  await expect(ghost).toBeVisible();
  const path = await ghost.getAttribute('d');
  await page.mouse.up();
  await expect(wires).toHaveCount(1);
  await expect(wires.locator('.circuit-wire-line')).toHaveAttribute('d', path!);
  await pull(page, pin('n2.Y'), pin('n3.A'));
  await expect(ghost).toHaveClass(/bad/);
  await page.mouse.up();
  await expect(page.locator('.circuit-canvas [role=alert]')).toContainText('уже подключён');
  await expect(wires).toHaveCount(1);
  await pull(page, pin('n2.Y'), pin('n3.B'));
  await page.mouse.up();
  await expect(wires).toHaveCount(2);
  await pin('n3.Y').click();
  await pin('n4.A').click();
  await expect(wires).toHaveCount(3);
  await expect(canvas.locator('.circuit-node.has-error')).toHaveCount(0);
  await button('Verilog').click();
  const verilog = page.getByLabel('Verilog из схемы');
  await expect(verilog).toContainText('module top');
  await expect(verilog).toContainText('&');
  await button('Вернуться к схеме').click();
  await expect(wires).toHaveCount(3);
});

test('wire release resolves the final pin and rewiring can be cancelled, applied and undone', async ({
  page,
  context,
}) => {
  const { pin, wires, canvas, ghost, button } = await open(page);
  const end = await middle(pin('n3.B'));
  const cdp = await context.newCDPSession(page);
  await pull(page, pin('n1.Y'), pin('n3.A'));
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    button: 'left',
    buttons: 0,
    clickCount: 1,
    ...end,
  });
  await cdp.detach();
  await expect(wires).toHaveAttribute('aria-label', /a\.Y → gate\.B/);
  await wires.press('Enter');
  const handle = canvas.locator('.wire-handle').last();
  await pull(page, handle, pin('n3.A'));
  await expect(ghost).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(wires).toHaveAttribute('aria-label', /a\.Y → gate\.B/);
  await pull(page, handle, pin('n3.A'));
  await expect(ghost).toBeVisible();
  await page.mouse.up();
  await expect(wires).toHaveAttribute('aria-label', /a\.Y → gate\.A/);
  await button('Отменить (Ctrl+Z)').click();
  await expect(wires).toHaveAttribute('aria-label', /a\.Y → gate\.B/);
});

test('double-click renames, numeric fields can be cleared and replaced, and arrows move the group', async ({
  page,
}) => {
  const { canvas, node, button } = await open(page);
  const gate = node('n3');
  await gate.dblclick();
  const rename = page.getByLabel('Новое имя элемента');
  await expect(rename).toBeVisible();
  await rename.fill('check');
  await rename.press('Enter');
  await expect(gate.locator('[aria-label^="Элемент check:"]')).toHaveCount(1);
  if (!(await page.locator('.circuit-inspector').count()))
    await button('Свойства и проблемы').click();
  const width = page
    .locator('.circuit-properties')
    .getByRole('spinbutton', { name: /Ширина/ })
    .first();
  await width.fill('');
  await expect(width).toHaveValue('');
  await width.press('8');
  await expect(width).toHaveValue('8');
  await button('Применить').click();
  await expect(gate.locator('.pin-bus')).toHaveCount(3);
  await canvas.press('Control+a');
  await canvas.press('Shift+ArrowRight');
  await expect(gate).toHaveAttribute('transform', 'translate(290 100)');
  await expect(node('n2')).toHaveAttribute('transform', 'translate(50 190)');
  await canvas.press('Control+z');
  await expect(gate).toHaveAttribute('transform', 'translate(240 100)');
});

test('duplicating a connected group keeps the grid, spacing and internal wire', async ({
  page,
}) => {
  const { canvas, node, pin, wires } = await open(page);
  await pull(page, pin('n1.Y'), pin('n3.A'));
  await page.mouse.up();
  await node('n1').click();
  await node('n3').click({ modifiers: ['Shift'] });
  await canvas.press('Control+d');
  await expect(wires).toHaveCount(2);
  const [a, b] = await Promise.all(
    ['n5', 'n6'].map((id) =>
      node(id).evaluate((el: SVGGElement) => {
        const { e, f } = el.transform.baseVal.getItem(0).matrix;
        return { x: e, y: f };
      }),
    ),
  );
  expect(Math.abs(a.x % 10) + Math.abs(a.y % 10)).toBe(0);
  expect(a).not.toEqual({ x: 0, y: 40 });
  expect(b).toEqual({ x: a.x + 240, y: a.y + 60 });
  await canvas.press('Control+z');
  await expect(wires).toHaveCount(1);
  await expect(node('n5')).toHaveCount(0);
});

test('resizing to a phone never stacks the two desktop panels', async ({ page }) => {
  const { button } = await open(page);
  const palette = page.locator('.circuit-palette');
  const inspector = page.locator('.circuit-inspector');
  await button('Свойства и проблемы').click();
  await expect(palette).toBeVisible();
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(palette).toBeHidden();
  await expect(inspector).toBeHidden();
  await button('Библиотека элементов').click();
  await expect(palette).toBeVisible();
  await button('Свойства и проблемы').click();
  await expect(palette).toBeHidden();
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 1520, height: 940 });
  await expect(palette).toBeVisible();
  await expect(inspector).toBeVisible();
});

test('space pans from a pin, the hand pans from a wire, and neither creates an edit', async ({
  page,
}) => {
  const { canvas, pin, wires, button } = await open(page);
  await canvas.focus();
  const before = await middle(pin('n1.Y'));
  await page.keyboard.down('Space');
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x + 45, before.y + 20, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  expect((await middle(pin('n1.Y'))).x - before.x).toBeCloseTo(45, 0);
  await expect(button('Отменить (Ctrl+Z)')).toBeDisabled();
  await pull(page, pin('n3.Y'), pin('n4.A'));
  await page.mouse.up();
  await expect(wires).toHaveCount(1);
  const wire = await middle(wires.locator('.circuit-wire-line'));
  await button('Рука: двигать полотно').click();
  await page.mouse.move(wire.x, wire.y);
  await page.mouse.down();
  await page.mouse.move(wire.x - 28, wire.y + 39, { steps: 4 });
  await page.mouse.up();
  expect((await middle(wires.locator('.circuit-wire-line'))).y - wire.y).toBeCloseTo(39, 0);
  await expect(canvas.locator('.circuit-wire.selected')).toHaveCount(0);
  await button('Отменить (Ctrl+Z)').click();
  await expect(wires).toHaveCount(0);
});
