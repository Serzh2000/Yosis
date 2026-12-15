import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

async function openWizard(page: Page, choice: RegExp) {
  await page.goto('/?tab=code&lang=ru');
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: choice }).click();
  return hub;
}

for (const [model, clock, leds, language] of [
  ['9K', '52', 6, 'SystemVerilog'],
  ['4K', '45', 1, 'Verilog'],
  ['1K', '47', 3, 'SystemVerilog'],
] as const) {
  test(`Tang Nano ${model} blink keeps its pins and ${language} through reload`, async ({
    page,
  }) => {
    const hub = await openWizard(page, /^Sipeed Tang Nano/);
    await hub.getByLabel('Язык проекта').selectOption({ label: language });
    await hub.getByLabel('Модель платы').selectOption({ label: `Sipeed Tang Nano ${model}` });
    await hub.getByRole('button', { name: 'Далее', exact: true }).click();
    await expect(hub.getByText(`Tang Nano ${model}`, { exact: true })).toBeVisible();
    const rows = hub.getByRole('table').getByRole('row');
    await expect(rows).toHaveCount(leds + 2);
    await expect(rows.nth(1).getByRole('cell').nth(1)).toHaveText(clock);
    await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
    await expect(hub).toHaveCount(0);
    await expect(page.locator('.editor-file-name:visible')).toHaveText(
      language === 'Verilog' ? 'top.v' : 'top.sv',
    );
    await page.getByRole('tab', { name: /^Выводы/ }).click();
    const pin = page.getByRole('button', { name: 'Вывод для clk', exact: true });
    await expect(pin).toContainText(clock);
    await page.reload();
    await expect(pin).toContainText(clock);
    await expect(page.locator('.app-statusbar')).toContainText(`Tang Nano ${model}`);
  });
}

test('a schematic can target 9K without falling back to a code template', async ({ page }) => {
  const hub = await openWizard(page, /^Из логических элементов/);
  await hub.getByLabel('Модель платы').selectOption('tangnano9k');
  await hub.getByRole('button', { name: 'Далее', exact: true }).click();
  await expect(hub.getByText('top.ysch', { exact: true })).toBeVisible();
  await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Конструктор/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.app-statusbar')).toContainText('Tang Nano 9K');
});

test('copying a 20K blink to 9K remaps pins and only offers a matching download', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const hub = await openWizard(page, /^Sipeed Tang Nano/);
  await hub.getByLabel('Модель платы').selectOption('tangnano20k');
  await hub.getByRole('button', { name: 'Далее', exact: true }).click();
  await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(hub).toHaveCount(0);
  await expect(page).toHaveURL(/project=/);
  const initial = page.url();
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await hub.getByRole('button', { name: 'Текущий проект', exact: true }).click();
  await hub.getByLabel('Плата для копии').selectOption('tangnano9k');
  await expect(hub.locator('.hub-board-copy')).toContainText('clk → 52');
  await hub.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(hub).toHaveCount(0);
  await expect(page.locator('.app-statusbar')).toContainText('Tang Nano 9K');
  await expect(page.getByRole('tab', { name: /Лаборатория/ })).toBeVisible();
  await page.locator('#tab-constraints').click();
  await expect(page.getByRole('button', { name: 'Вывод для clk', exact: true })).toContainText(
    '52',
  );
  await page.screenshot({ path: info.outputPath('9k-pins.png') });
  if (!(await page.locator('#tab-board').isVisible()))
    await page.locator('.sh-tab-group-toggle').click();
  await page.locator('#tab-board').click();
  const panel = page.locator('.board-workspace');
  await expect(panel).toContainText('GW1NR-LV9QN88PC6/I5');
  await expect(panel.locator('.programming-panel')).toHaveCount(0);
  await expect(panel.locator('a[download]')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Открыть «Кристалл»' }).click();
  await expect(page.locator('.physical-build-heading')).toContainText('GW1N-9C');
  await page.getByRole('button', { name: 'Синтезировать', exact: true }).first().click();
  await expect(page.locator('#tab-rtl')).toHaveAccessibleName(/^RTL · Готово/, { timeout: 60_000 });
  await page.locator('#tab-chip').click();
  const place = page.getByRole('button', { name: 'Разместить и собрать', exact: true });
  await expect(place).toBeEnabled({ timeout: 30_000 });
  await place.click();
  await expect(page.locator('.physical-job-status a[href$="design.fs"]')).toBeVisible({
    timeout: 90_000,
  });
  await page.locator('#tab-board').click();
  const file = panel.locator('.programming-artifact.is-ready a[download]');
  await expect(file).toBeVisible();
  await page.screenshot({ path: info.outputPath('9k-download.png') });
  const download = page.waitForEvent('download');
  await file.click();
  const fs = await readFile(await (await download).path(), 'utf8');
  const commands = fs.split(/\r?\n/).filter((line) => /^[01]+$/.test(line));
  expect(Number.parseInt(commands[3].slice(-32), 2)).toBe(0x1100481b);
  await page.goto(initial);
  await expect(page.locator('.app-statusbar')).toContainText('Tang Nano 20K');
  expect(errors).toEqual([]);
});

test('a plain HDL folder prompts for the model while a Gowin project uses its part number', async ({
  page,
}, testInfo) => {
  const dir = testInfo.outputPath('example');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'top.v'), 'module top(input a, output b); assign b=a; endmodule');
  await page.goto('/?tab=code&lang=ru');
  const folder = page.locator('input[webkitdirectory]');
  await folder.setInputFiles(dir);
  const choice = page.getByRole('dialog', { name: 'Выберите плату Tang' });
  await choice.getByRole('button', { name: /Tang Nano 1K/ }).click();
  await expect(page.locator('.app-statusbar')).toContainText('Tang Nano 1K');
  await writeFile(
    join(dir, 'demo.gprj'),
    '<Project><Device name="GW1NR-9C" pn="GW1NR-LV9QN88PC6/I5">gw1nr9c-004</Device><File path="top.v"/></Project>',
  );
  await folder.setInputFiles(dir);
  await expect(page.locator('.app-statusbar')).toContainText('Tang Nano 9K');
  await expect(choice).toHaveCount(0);
});
