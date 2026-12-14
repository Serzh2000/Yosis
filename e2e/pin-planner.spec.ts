import { expect, test, type Page } from '@playwright/test';
import type { Project } from '../shared/types';

async function openPlanner(page: Page, project: Project) {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('pin-planner-test-seeded')) return;
    sessionStorage.setItem('pin-planner-test-seeded', 'true');
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=constraints');
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
}

test('a saved pin assignment stays visible when its port is missing from the current design', async ({
  page,
}) => {
  const project: Project = {
    name: 'renamed-output',
    top: 'top',
    board: 'tangnano20k',
    files: [
      {
        name: 'top.v',
        content: 'module top(input clk, output [1:0] led); assign led = {clk, ~clk}; endmodule',
      },
      {
        name: 'board.cst',
        content: [
          'IO_LOC "clk" 4;',
          'CLOCK_LOC "clk" BUFG;',
          'IO_LOC "led_n[0]" 15; // first status LED',
          'IO_PORT "led_n[0]" IO_TYPE=LVCMOS33 DRIVE=8;',
          'CLOCK_LOC "led_n[0]" BUFG;',
          'IO_LOC "led[1]" 16;',
          'IO_PORT "led[1]" IO_TYPE=LVCMOS33 DRIVE=4;',
        ].join('\n'),
      },
    ],
  };
  await openPlanner(page, project);

  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const pin = panel.getByRole('button', { name: 'Вывод для led[0]', exact: true });
  const picker = page.getByRole('dialog', { name: 'Выберите вывод для led[0]' });
  const search = picker.getByRole('textbox', { name: 'Поиск вывода' });
  const led0 = picker.getByRole('button', { name: /^15\s/ });
  const led1 = picker.getByRole('button', { name: /^16\s/ });
  const editor = panel.getByRole('region', { name: 'Назначение выбранного порта' });
  const ports = panel.getByRole('region', { name: 'Порты и записи .cst' });
  const table = ports.getByRole('table');
  const oldPin = table.getByRole('button', { name: 'Вывод для led_n[0]', exact: true });
  const oldRow = table.getByRole('row').filter({
    has: page.getByRole('button', { name: 'Вывод для led_n[0]', exact: true }),
  });
  const map = panel.getByRole('region', { name: 'Корпус и назначение' });

  await expect(pin).toHaveText('Выбрать');
  await expect(ports.getByText(/3 из 4 назначено/)).toBeVisible();
  await expect(oldRow.getByRole('button', { name: 'led_n[0]', exact: true })).toBeVisible();
  await expect(oldRow.getByText('Из .cst', { exact: true })).toBeVisible();
  await expect(oldPin).toContainText('15');
  await expect(map.getByRole('button', { name: /^Вывод 15\b.*\.cst.*led_n\[0\]/ })).toBeVisible();
  await pin.click();
  await search.fill('LED');
  await expect(led0).toContainText('Занят в .cst: led_n[0]');
  await expect(led1).toContainText('Занят: led[1]');
  const matchingPins = picker.getByRole('button', { name: /^\d+\b/ });
  await search.press('ArrowDown');
  await expect(matchingPins.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(matchingPins.nth(1)).toBeFocused();
  await led0.click();
  await expect(editor.getByRole('button', { name: 'Переназначить', exact: true })).toBeDisabled();
  await expect(editor.getByRole('alert')).toContainText('Прочитать порты');
  await expect(pin).toHaveText('Выбрать');

  await pin.click();
  await search.fill('LED');
  await picker.getByRole('button', { name: 'Проверить порты', exact: true }).click();
  await expect(led0).toContainText('Устарело: led_n[0]', { timeout: 90_000 });
  await expect(picker).toBeVisible();
  await expect(search).toHaveValue('LED');
  await expect(led1).toContainText('Занят: led[1]');
  await led0.click();
  await expect(picker).toBeHidden();
  await expect(oldPin).toContainText('15');
  await expect(editor).toContainText('led_n[0]');

  const textView = panel.getByRole('button', { name: 'Текст .cst', exact: true });
  const plannerView = panel.getByRole('button', { name: 'Планировщик выводов', exact: true });
  const constraints = panel.locator('.pin-text-editor .view-lines');
  await textView.click();
  await expect(constraints).toContainText(/IO_LOC\s+"led_n\[0\]"\s+15;/);
  await expect(constraints).not.toContainText(/IO_LOC\s+"led\[0\]"\s+15;/);
  await plannerView.click();
  await editor.getByRole('button', { name: 'Заменить запись', exact: true }).click();
  await expect(pin).toContainText('15');
  await expect(ports.getByText(/3 из 3 назначено/)).toBeVisible();
  await expect(oldRow).toHaveCount(0);

  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();
  await page.reload();
  await expect(pin).toContainText('15');
  await textView.click();
  await expect(constraints).toContainText(/IO_LOC\s+"led\[0\]"\s+15;/);
  await expect(constraints).not.toContainText(/(?:IO_LOC|IO_PORT)\s+"led_n\[0\]"/);
  await expect(constraints).toContainText('first status LED');
  await expect(constraints).toContainText(/CLOCK_LOC\s+"clk"\s+BUFG;/);
  await expect(constraints).toContainText(/CLOCK_LOC\s+"led_n\[0\]"\s+BUFG;/);
  await expect(constraints).toContainText(/IO_PORT\s+"led\[1\]"\s+IO_TYPE=LVCMOS33\s+DRIVE=4;/);

  await plannerView.click();
  await pin.click();
  await search.fill('LED1');
  await led1.click();
  await expect(editor.getByRole('button', { name: 'Переназначить', exact: true })).toBeEnabled();
  await editor.getByRole('button', { name: 'Освободить вывод 16', exact: true }).click();
  const otherPin = panel.getByRole('button', { name: 'Вывод для led[1]', exact: true });
  await expect(otherPin).toHaveText('Выбрать');
  await expect(pin).toContainText('15');
  await expect(editor.getByRole('button', { name: 'Назначить', exact: true })).toBeEnabled();
  await textView.click();
  await expect(constraints).not.toContainText(/IO_LOC\s+"led\[1\]"/);
  await expect(constraints).toContainText(/IO_PORT\s+"led\[1\]"\s+IO_TYPE=LVCMOS33\s+DRIVE=4;/);
});

test('saved assignments stay visible while parameterized ports await synthesis', async ({
  page,
}) => {
  await openPlanner(page, {
    name: 'parameterized-output',
    top: 'top',
    board: 'tangnano20k',
    files: [
      {
        name: 'top.v',
        content:
          'module top #(parameter WIDTH = 2)(input clk, output [WIDTH-1:0] led); assign led = {WIDTH{clk}}; endmodule',
      },
      { name: 'board.cst', content: 'IO_LOC "clk" 4;\nIO_LOC "led[0]" 15;' },
    ],
  });

  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const pin = panel.getByRole('button', { name: 'Вывод для led[0]', exact: true });
  const row = panel.getByRole('row').filter({
    has: page.getByRole('button', { name: 'Вывод для led[0]', exact: true }),
  });
  await expect(pin).toContainText('15');
  await expect(row.getByText('Из .cst', { exact: true })).toBeVisible();

  await panel.getByRole('button', { name: 'Прочитать порты', exact: true }).click();
  await expect(row.getByText('Из .cst', { exact: true })).toBeHidden({ timeout: 90_000 });
  await expect(pin).toContainText('15');
  await pin.click();
  const picker = page.getByRole('dialog', { name: 'Выберите вывод для led[0]' });
  await expect(picker.getByRole('button', { name: /^15\s/ })).toContainText('Текущий вывод');
});

test('the pin planner and CST editor update the same assignments in both directions', async ({
  page,
}) => {
  await openPlanner(page, {
    name: 'visual-cst',
    top: 'top',
    board: 'tangnano20k',
    files: [
      {
        name: 'top.v',
        content: 'module top(input clk, output led); assign led = clk; endmodule',
      },
      { name: 'board.cst', content: 'IO_LOC "clk" 4;' },
      {
        name: 'lights.cst',
        content: [
          'IO_LOC "led_n[0]" 15; // keep the LED note',
          'IO_PORT "led_n[0]" IO_TYPE=LVCMOS33 DRIVE=8;',
          'IO_PORT "spare" IO_TYPE=LVCMOS33;',
        ].join('\n'),
      },
    ],
  });

  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const ports = panel.getByRole('table');
  const editor = panel.getByRole('region', { name: 'Назначение выбранного порта' });
  const map = panel.getByRole('region', { name: 'Корпус и назначение' });
  const filter = panel.getByRole('textbox', { name: 'Найти порт', exact: true });
  const oldPin = ports.getByRole('button', { name: 'Вывод для led_n[0]', exact: true });
  const row = ports.getByRole('row').filter({
    has: page.getByRole('button', { name: 'Вывод для led_n[0]', exact: true }),
  });
  const textView = panel.getByRole('button', { name: 'Текст .cst', exact: true });
  const plannerView = panel.getByRole('button', { name: 'Планировщик выводов', exact: true });

  await expect(ports.getByRole('button', { name: 'led', exact: true })).toBeVisible();
  const sparePin = ports.getByRole('button', { name: 'Вывод для spare', exact: true });
  await expect(sparePin).toHaveText('Выбрать');
  await filter.fill('led_n[0]');
  await expect(row).toBeVisible();
  await expect(ports.getByRole('button', { name: 'led', exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Файл назначений')).toHaveValue('board.cst');
  await expect(row.getByRole('button', { name: 'led_n[0]', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await oldPin.click();
  await expect(panel.getByLabel('Файл назначений')).toHaveValue('lights.cst');
  const picker = page.getByRole('dialog', { name: 'Выберите вывод для led_n[0]' });
  await expect(picker.getByRole('button', { name: /^15\s/ })).toContainText('Текущий вывод');
  await picker.getByRole('textbox', { name: 'Поиск вывода' }).fill('17');
  await picker.getByRole('button', { name: /^17\s/ }).click();
  await expect(oldPin).toContainText('15');
  await expect(editor.getByText('Черновик назначения', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: /lights\.cst:1/ }).click();

  const rawEditor = panel.getByRole('textbox', { name: 'Editor content', exact: true });
  const source = panel.locator('.pin-text-editor .view-lines');
  await expect(rawEditor).toBeFocused();
  await expect(source).toContainText(/IO_LOC\s+"led_n\[0\]"\s+15;/);
  await plannerView.click();
  await editor.getByRole('button', { name: 'Назначить', exact: true }).click();
  await expect(oldPin).toContainText('17');
  await expect(map.getByRole('button', { name: /^Вывод 17\b.*led_n\[0\]/ })).toBeVisible();

  await textView.click();
  await expect(panel.getByLabel('Файл назначений')).toHaveValue('lights.cst');
  await expect(source).toContainText(/IO_LOC\s+"led_n\[0\]"\s+17;/);
  await expect(source).toContainText('keep the LED note');
  await expect(source).toContainText(/IO_PORT\s+"led_n\[0\]".*DRIVE=8;/);
  await rawEditor.press('Control+End');
  await page.keyboard.insertText('\nIO_LOC "manual_only" 19;');
  await expect(source).toContainText(/IO_LOC\s+"manual_only"\s+19;/);

  await plannerView.click();
  await filter.clear();
  const addedPin = ports.getByRole('button', { name: 'Вывод для manual_only', exact: true });
  await expect(addedPin).toContainText('19');
  await expect(map.getByRole('button', { name: /^Вывод 19\b.*manual_only/ })).toBeVisible();
  await addedPin.click();
  const addedPicker = page.getByRole('dialog', { name: 'Выберите вывод для manual_only' });
  await expect(addedPicker.getByRole('button', { name: /^19\s/ })).toContainText('Текущий вывод');
  await page.keyboard.press('Escape');

  await sparePin.click();
  const sparePicker = page.getByRole('dialog', { name: 'Выберите вывод для spare' });
  await sparePicker.getByRole('textbox', { name: 'Поиск вывода' }).fill('18');
  await sparePicker.getByRole('button', { name: /^18\s/ }).click();
  await editor.getByRole('button', { name: 'Назначить', exact: true }).click();
  await expect(sparePin).toContainText('18');
  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();
  await page.reload();
  await expect(addedPin).toContainText('19');
  await expect(oldPin).toContainText('17');
  await expect(sparePin).toContainText('18');
});

const reviewProject: Project = {
  name: 'pins-review',
  top: 'top',
  board: 'tangnano20k',
  files: [
    {
      name: 'top.v',
      content: 'module top(input clk, output led); assign led = clk; endmodule',
    },
    {
      name: 'board.cst',
      content: [
        'IO_LOC "clk" 4;',
        ...Array(65).fill('// board notes'),
        'IO_LOC "old_led" 15;',
      ].join('\n'),
    },
    { name: 'extra.cst', content: '// assignments for extra devices' },
  ],
};

test('an empty port search never chooses a port implicitly', async ({ page }) => {
  await openPlanner(page, reviewProject);
  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const ports = panel.getByRole('region', { name: 'Порты и записи .cst' });
  const editor = panel.getByRole('region', { name: 'Назначение выбранного порта' });
  const map = panel.getByRole('region', { name: 'Корпус и назначение' });
  const filter = ports.getByRole('textbox', { name: 'Найти порт', exact: true });
  const assign = editor.getByRole('button', { name: 'Назначить', exact: true });

  await filter.fill('not_a_port');
  await expect(ports.getByText('Ничего не найдено', { exact: true })).toBeVisible();
  const sparePin = map.getByRole('button', { name: /^Вывод 10\b/ });
  await sparePin.locator('.pin-pad').click();
  const pinDetails = page.getByRole('dialog', { name: 'Что написано у вывода 10' });
  if (await pinDetails.isVisible()) await page.keyboard.press('Escape');
  await expect(assign.and(page.locator(':enabled'))).toHaveCount(0);
  await expect(editor.getByText('Черновик назначения', { exact: true })).toHaveCount(0);

  await filter.clear();
  await ports.getByRole('button', { name: 'led', exact: true }).click();
  await filter.fill('not_a_port');
  await expect(ports.getByText('Ничего не найдено', { exact: true })).toBeVisible();
  await expect(editor.getByText('led', { exact: true })).toBeVisible();
});

test('reviewing an old constraint opens its line and preserves the assignment draft and file', async ({
  page,
}) => {
  await openPlanner(page, reviewProject);
  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const ports = panel.getByRole('region', { name: 'Порты и записи .cst' });
  const editor = panel.getByRole('region', { name: 'Назначение выбранного порта' });
  const destination = panel.getByLabel('Файл назначений');
  const signal = ports.getByRole('button', { name: 'led', exact: true });
  const pin = ports.getByRole('button', { name: 'Вывод для led', exact: true });

  await destination.selectOption('extra.cst');
  await pin.click();
  const picker = page.getByRole('dialog', { name: 'Выберите вывод для led' });
  await picker.getByRole('button', { name: /^17\s/ }).click();
  const draft = editor.getByText('Черновик назначения', { exact: true });
  await expect(draft).toBeVisible();
  await signal.click();
  await expect(draft).toBeVisible();
  await expect(pin).toHaveText('Выбрать');

  await ports.getByRole('button', { name: /board\.cst:67/ }).click();
  const rawEditor = panel.getByRole('textbox', { name: 'Editor content', exact: true });
  await expect(rawEditor).toBeFocused();
  await expect(panel.locator('.pin-text-editor .editor-status')).toContainText(/Строка 67\b/);
  await expect(panel.locator('.pin-text-editor .view-lines')).toContainText('old_led');

  await panel.getByRole('button', { name: 'Планировщик выводов', exact: true }).click();
  await expect(destination).toHaveValue('extra.cst');
  await expect(draft).toBeVisible();
  await editor.getByRole('button', { name: 'Назначить', exact: true }).click();
  await expect(pin).toContainText('17');
  await panel.getByRole('button', { name: 'Текст .cst', exact: true }).click();
  const source = panel.locator('.pin-text-editor .view-lines');
  await expect(destination).toHaveValue('board.cst');
  await expect(source).not.toContainText(/IO_LOC\s+"led"\s+17;/);
  await destination.selectOption('extra.cst');
  await expect(source).toContainText(/IO_LOC\s+"led"\s+17;/);
});
