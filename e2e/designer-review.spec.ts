import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  emptyCircuit,
  newCircuitNode,
  starterCircuit,
  type CircuitDocument,
} from '../shared/schematic';
import type { Project, SourceFile } from '../shared/types';

test.use({ viewport: { width: 1500, height: 950 } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const node = (page: Page, id: string) => page.locator(`[data-node="${id}"]`).first();
const canvas = (page: Page) => page.getByRole('group', { name: 'Конструктор логической схемы' });
const undo = (page: Page) => button(page, 'Отменить (Ctrl+Z)');
const redo = (page: Page) => button(page, 'Повторить (Ctrl+Y)');

async function seed(
  page: Page,
  doc: CircuitDocument,
  files: SourceFile[],
  tab: 'constraints' | 'design',
) {
  const project: Project = {
    name: 'designer-review',
    top: 'top',
    board: 'tangnano20k',
    files: [{ name: 'top.ysch', content: JSON.stringify(doc, null, 2) }, ...files],
  };
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('designer-seeded')) return;
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
    sessionStorage.setItem('designer-seeded', '1');
  }, project);
  await page.goto(`/?tab=${tab}&lang=ru`);
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
}

function savedFiles(page: Page) {
  return page.evaluate(
    () =>
      new Promise<SourceFile[]>((resolve, reject) => {
        const id = new URL(location.href).searchParams.get('project')!;
        const open = indexedDB.open('yosis.projects.v2');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('projects').objectStore('projects').get(id);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            resolve(read.result?.project?.files ?? []);
          };
        };
      }),
  );
}

function anchor(element: Locator) {
  return element.evaluate((group: SVGGElement) => {
    const matrix = group.getScreenCTM()!;
    const point = new DOMPoint(24, 18).matrixTransform(matrix);
    return { x: point.x, y: point.y, scale: matrix.a };
  });
}

test('designer moves preserve both CSTs and rename/delete history restores the active CST bytes', async ({
  page,
}) => {
  const doc = starterCircuit();
  const first = {
    name: 'first.cst',
    content: 'IO_LOC "s1" 88;\nIO_LOC "led0" 16;\nIO_PORT "led0" DRIVE=8;\n',
  };
  const second = {
    name: 'second.cst',
    content:
      'IO_LOC "s1" 88;\nIO_PORT "s1" IO_TYPE=LVCMOS33 PULL_MODE=NONE;\nIO_LOC "led0" 15;\nIO_PORT "led0" DRIVE=8;\n',
  };
  await seed(page, doc, [first, second], 'constraints');
  const choose = page.getByLabel('Файл назначений');
  await choose.selectOption(second.name);
  await expect(choose).toHaveValue(second.name);
  await page.locator('#tab-design').click();
  const s1 = node(page, doc.nodes[0].id);
  await expect(s1).toBeVisible();
  await canvas(page).press('f');
  const read = async () => {
    const [schematic, ...constraints] = await savedFiles(page);
    const buttonNode =
      schematic &&
      (JSON.parse(schematic.content) as CircuitDocument).nodes.find(
        (item) => item.id === doc.nodes[0].id,
      );
    return { name: buttonNode?.name, x: buttonNode?.x, constraints };
  };
  const before = { name: 's1', x: doc.nodes[0].x, constraints: [first, second] };
  await expect.poll(read).toEqual(before);
  const point = await anchor(s1);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 20 * point.scale, point.y, { steps: 6 });
  await page.mouse.up();
  const moved = { ...before, x: before.x + 20 };
  await expect.poll(read).toEqual(moved);
  await undo(page).click();
  await expect.poll(read).toEqual(before);
  await redo(page).click();
  await expect.poll(read).toEqual(moved);

  await canvas(page).press('F2');
  const rename = page.getByLabel('Новое имя элемента');
  await rename.fill('renamed');
  await rename.press('Enter');
  const unchanged = 'IO_LOC "led0" 15;\nIO_PORT "led0" DRIVE=8;\n';
  const renamed = {
    ...moved,
    name: 'renamed',
    constraints: [
      first,
      {
        ...second,
        content: `${unchanged}IO_LOC "renamed" 88;\nIO_PORT "renamed" IO_TYPE=LVCMOS33 PULL_MODE=NONE;\n`,
      },
    ],
  };
  await expect.poll(read).toEqual(renamed);

  await canvas(page).press('Delete');
  const deleted = {
    name: undefined,
    x: undefined,
    constraints: [first, { ...second, content: unchanged }],
  };
  await expect.poll(read).toEqual(deleted);
  await undo(page).click();
  await expect.poll(read).toEqual(renamed);
  await undo(page).click();
  await expect.poll(read).toEqual(moved);
  await redo(page).click();
  await expect.poll(read).toEqual(renamed);
  await redo(page).click();
  await expect.poll(read).toEqual(deleted);
  await page.locator('#tab-constraints').click();
  await expect(choose).toHaveValue(second.name);
});

test('clicking an individual clock leaves other clocks idle and 64-bit values stay exact', async ({
  page,
}) => {
  const doc = emptyCircuit();
  const add = (
    kind: Parameters<typeof newCircuitNode>[1],
    name: string,
    x: number,
    y: number,
    params = {},
  ) => {
    const created = { ...newCircuitNode(doc, kind, params), name, x, y };
    doc.nodes.push(created);
    return created.id;
  };
  const connect = (from: string, output: string, to: string, input: string) =>
    doc.wires.push({
      id: `w${doc.wires.length + 1}`,
      from: { node: from, pin: output },
      to: { node: to, pin: input },
    });
  const clock = add('clock27', 'clk', 80, 80);
  const s1 = add('button', 's1', 80, 230);
  connect(clock, 'Y', add('counter', 'count_clk', 280, 80, { width: 4 }), 'CLK');
  connect(s1, 'Y', add('counter', 'count_s1', 280, 230, { width: 4 }), 'CLK');
  connect(
    doc.nodes.find((item) => item.name === 'count_clk')!.id,
    'Q',
    add('output', 'yclk', 480, 80, { width: 4 }),
    'A',
  );
  connect(
    doc.nodes.find((item) => item.name === 'count_s1')!.id,
    'Q',
    add('output', 'ys1', 480, 230, { width: 4 }),
    'A',
  );
  connect(
    add('input', 'bus', 80, 380, { width: 64 }),
    'Y',
    add('output', 'wide', 480, 380, { width: 64 }),
    'A',
  );
  await seed(page, doc, [], 'design');
  await expect(canvas(page)).toBeVisible();
  await button(page, 'Свойства и проблемы').click();
  await button(page, 'Предпросмотр').click();
  await canvas(page).press('f');
  const clockSelect = page.getByLabel('Источник тактов');
  await clockSelect.selectOption(s1);

  const value = (from: string, to: string) =>
    canvas(page).locator(`.circuit-wire[aria-label*="${from} → ${to},"] > title`);
  const clockCount = value('count_clk.Q', 'yclk.A');
  const s1Count = value('count_s1.Q', 'ys1.A');
  const boardClock = await anchor(node(page, clock));
  for (let i = 0; i < 4; i++) await page.mouse.click(boardClock.x, boardClock.y);
  await expect(clockCount).toHaveText('0100');
  await expect(s1Count).toHaveText('0000');
  const boardButton = await anchor(node(page, s1));
  await page.mouse.click(boardButton.x, boardButton.y);
  await expect(s1Count).toHaveText('0001');
  await button(page, 'Такт').click();
  await expect(s1Count).toHaveText('0010');
  await expect(clockCount).toHaveText('0100');

  const bus = page.getByRole('textbox', { name: /^bus \(/ });
  const wideValue = value('bus.Y', 'wide.A');
  await bus.fill('9007199254740993');
  await expect(wideValue).toHaveText('0x20000000000001');
  await bus.fill('18446744073709551615');
  await expect(bus).toHaveValue('18446744073709551615');
  await expect(wideValue).toHaveText('0xFFFFFFFFFFFFFFFF');
});

test('duplicate keeps a named net connected through undo and redo', async ({ page }) => {
  const doc = emptyCircuit();
  for (const [kind, name, x, y] of [
    ['input', 'source', 80, 80],
    ['tag_out', 'bus_link', 330, 80],
    ['tag_in', 'bus_link', 80, 250],
    ['output', 'result', 330, 250],
  ] as const) {
    doc.nodes.push({ ...newCircuitNode(doc, kind), name, x, y });
  }
  doc.wires.push(
    { id: 'w1', from: { node: 'n1', pin: 'Y' }, to: { node: 'n2', pin: 'A' } },
    { id: 'w2', from: { node: 'n3', pin: 'Y' }, to: { node: 'n4', pin: 'A' } },
  );
  await seed(page, doc, [], 'design');
  await expect(canvas(page)).toBeVisible();
  const read = async () => {
    const source = (await savedFiles(page)).find((file) => file.name === 'top.ysch');
    return source ? (JSON.parse(source.content) as CircuitDocument) : null;
  };
  await expect.poll(read).toEqual(doc);
  await canvas(page).press('Control+a');
  await canvas(page).press('Control+d');
  await expect.poll(async () => (await read())?.nodes.length).toBe(8);
  const duplicated = await read();
  expect(duplicated?.nodes.slice(4).map(({ name }) => name)).toEqual([
    'source_copy1',
    'bus_link_copy1',
    'bus_link_copy1',
    'result_copy1',
  ]);
  expect(duplicated?.wires).toHaveLength(4);
  await button(page, 'Verilog').click();
  const verilog = page.getByLabel('Verilog из схемы');
  await expect(verilog).toContainText('assign result = bus_link;');
  await expect(verilog).toContainText('assign result_copy1 = bus_link_copy1;');
  await expect(verilog).toContainText('assign bus_link_copy1 = source_copy1;');
  await button(page, 'Вернуться к схеме').click();
  await undo(page).click();
  await expect.poll(read).toEqual(doc);
  await redo(page).click();
  await expect.poll(read).toEqual(duplicated);
});
