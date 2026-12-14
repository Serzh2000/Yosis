import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Project } from '../shared/types';
import { parseVcd } from '../src/lib/vcd';
import { topSignal } from '../src/lib/virtual-board';
import { valueAt } from '../src/lib/waveform';

async function openSimulation(page: Page, content: string) {
  const project: Project = {
    name: 'simulation-setup',
    board: 'tangnano20k',
    top: 'top',
    files: [{ name: 'top.v', content }],
  };
  await page.addInitScript((value) => {
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=simulation&lang=ru', { waitUntil: 'domcontentloaded' });
  const panel = page.locator('#panel-simulation');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Сначала синтезировать проект', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Симулировать', exact: true })).toBeEnabled({
    timeout: 60_000,
  });
  return panel;
}

test('the scenario guide sets up clock and sweep, then runs the edited sequence', async ({
  page,
}) => {
  const panel = await openSimulation(
    page,
    `module top(input clk, rst_n, a, b, output reg y);
      always @(posedge clk) if (!rst_n) y <= 0; else y <= a ^ b;
    endmodule`,
  );
  await expect(panel.locator('.simulation-run-summary')).toContainText('clk');
  await panel.getByRole('button', { name: 'Настроить сценарий', exact: true }).click();
  const configuration = panel.getByRole('complementary', { name: 'Сценарий симуляции' });
  const overview = configuration.getByRole('tab', { name: 'Обзор', exact: true });
  await expect(overview).toBeFocused();
  await configuration.getByRole('button', { name: /Работа по тактам/ }).click();
  await expect(configuration.getByRole('combobox', { name: 'Тактовый вход' })).toHaveValue('clk');
  await expect(configuration.getByRole('combobox', { name: 'Сигнал сброса' })).toHaveValue('rst_n');
  await configuration.getByRole('spinbutton', { name: 'Период тактового сигнала, нс' }).fill('15');
  await overview.click();
  await configuration.getByRole('button', { name: /Все комбинации входов/ }).click();
  await expect(configuration.getByRole('tab', { name: 'Входы', exact: true })).toBeFocused();
  await expect(configuration.getByRole('button', { name: 'Перебрать входы' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(configuration.getByRole('heading', { name: 'Начальные значения' })).toBeVisible();
  await expect(configuration.getByText('во вкладке «События»', { exact: false })).toBeVisible();
  await expect(panel.locator('.simulation-scenario-button')).toContainText('4 комбинации');
  await configuration.getByRole('button', { name: 'Посмотреть шаги', exact: true }).click();
  await expect(configuration.getByRole('spinbutton', { name: 'Период шага 1' })).toHaveValue('3');
  await configuration.getByRole('textbox', { name: 'a, шаг 1' }).fill('1');
  await configuration.getByRole('tab', { name: 'Запуск', exact: true }).click();
  await configuration.getByRole('spinbutton', { name: 'Циклов сброса' }).fill('3');
  await overview.click();
  await expect(configuration.locator('.simulation-run-summary')).toContainText('90 нс');
  await expect(
    configuration.getByText('Текущие шаги будут заменены.', { exact: false }),
  ).toBeVisible();
  await configuration.getByRole('button', { name: /Свои изменения входов/ }).click();
  await expect(configuration.getByRole('textbox', { name: 'a, шаг 1' })).toHaveValue('1');
  await expect(configuration.getByRole('spinbutton', { name: 'Период шага 1' })).toHaveValue('3');
  await configuration.getByRole('button', { name: 'Запустить сценарий' }).click();
  await expect(panel.locator('.waveform-track-svg').first()).toBeVisible({ timeout: 60_000 });
  await expect(configuration).toBeHidden();

  const vcd = panel.getByRole('group', { name: 'VCD', exact: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    vcd.getByRole('button', { name: 'Скачать VCD', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('wave.vcd');
  const contents = await readFile(await download.path());
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    vcd.getByRole('button', { name: 'Открыть VCD', exact: true }).click(),
  ]);
  await fileChooser.setFiles({ name: 'проверка.vcd', mimeType: 'text/plain', buffer: contents });
  await expect(panel.locator('.simulation-title').getByText('проверка.vcd')).toBeVisible();
  await expect(panel.locator('.waveform-track-svg').first()).toBeVisible();
});

async function readWaveform(page: Page) {
  const panel = page.locator('#panel-simulation');
  await expect(panel.locator('.waveform-track-svg').first()).toBeVisible({ timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Скачать VCD', exact: true }).click();
  const download = await downloadPromise;
  return parseVcd(await readFile(await download.path(), 'utf8'));
}

test('a source edit blocks the sweep until RTL is rebuilt with the added input', async ({
  page,
}) => {
  const panel = await openSimulation(
    page,
    'module top(input a, output y); assign y = ~a; endmodule',
  );
  await panel.getByRole('button', { name: 'Настроить сценарий', exact: true }).click();
  const configuration = panel.getByRole('complementary', { name: 'Сценарий симуляции' });
  await configuration.getByRole('button', { name: /Все комбинации входов/ }).click();
  await expect(panel.locator('.simulation-scenario-button')).toContainText('2 комбинации');

  await page.getByRole('tab', { name: /^Код/ }).click();
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('module top(input a, b, output y); assign y = a ^ b; endmodule');
  await page.getByRole('tab', { name: /^Диаграммы/ }).click();

  const simulate = panel.getByRole('button', { name: 'Симулировать', exact: true });
  await expect(simulate).toBeDisabled();
  await expect(configuration.getByRole('button', { name: 'Перебрать входы' })).toBeHidden();
  await configuration.getByRole('button', { name: 'Пересинтезировать RTL', exact: true }).click();
  await expect(simulate).toBeEnabled({ timeout: 60_000 });
  await expect(panel.locator('.simulation-scenario-button')).toContainText('4 комбинации');
  await configuration.getByRole('button', { name: 'Запустить сценарий', exact: true }).click();

  const trace = await readWaveform(page);
  const a = topSignal(trace, 'a')!;
  const b = topSignal(trace, 'b')!;
  expect(
    [5, 15, 25, 35]
      .map((ns) => {
        const time = (ns * 1e6) / trace.timescaleFs;
        return valueAt(a, time) + valueAt(b, time);
      })
      .sort(),
  ).toEqual(['00', '01', '10', '11']);
});

test('an automatic sweep samples every value after the reset duration changes', async ({
  page,
}) => {
  const panel = await openSimulation(
    page,
    `module top(input clk, rst_n, a, output reg y);
      always @(posedge clk) if (!rst_n) y <= 0; else y <= a;
    endmodule`,
  );
  await panel.getByRole('button', { name: 'Настроить сценарий', exact: true }).click();
  const configuration = panel.getByRole('complementary', { name: 'Сценарий симуляции' });
  await configuration.getByRole('button', { name: /Все комбинации входов/ }).click();
  await configuration.getByRole('tab', { name: 'Запуск', exact: true }).click();
  const resetCycles = configuration.getByRole('spinbutton', { name: 'Циклов сброса' });
  const cycles = configuration.getByRole('spinbutton', { name: 'Число циклов' });
  await expect(cycles).toHaveValue('4');
  await resetCycles.fill('10000');
  await expect(configuration.getByRole('button', { name: 'Запустить сценарий' })).toBeDisabled();
  await resetCycles.fill('3');
  await expect(cycles).toHaveValue('5');
  await configuration.getByRole('tab', { name: /^События/ }).click();
  await expect(configuration.getByRole('spinbutton', { name: 'Период шага 1' })).toHaveValue('4');
  await configuration.getByRole('button', { name: 'Запустить сценарий', exact: true }).click();

  const trace = await readWaveform(page);
  const clock = topSignal(trace, 'clk')!;
  const reset = topSignal(trace, 'rst_n')!;
  const a = topSignal(trace, 'a')!;
  const y = topSignal(trace, 'y')!;
  const afterReset = clock.changes.filter(
    ({ time, value }) => value === '1' && valueAt(reset, time) === '1',
  );
  expect(afterReset.map(({ time }) => [valueAt(a, time), valueAt(y, time)])).toEqual([
    ['0', '0'],
    ['1', '1'],
  ]);
});

test('simulation controls fit a 320px screen with a long input name', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const input = 'payload_word_with_a_long_verilog_name';
  const panel = await openSimulation(
    page,
    `
    module top(input [1:0] ${input}, input a, output y);
      assign y = ^${input} ^ a;
    endmodule
  `,
  );
  const toolbar = panel.locator('.simulation-toolbar');
  const scenario = toolbar.getByRole('button', { name: 'Параметры симуляции' });
  await scenario.click();
  const configuration = panel.getByRole('complementary', { name: 'Сценарий симуляции' });
  await configuration.getByRole('tab', { name: 'Входы', exact: true }).click();

  const constant = configuration.getByRole('button', { name: 'Постоянные входы' });
  await constant.click();
  await expect(constant).toHaveAttribute('aria-pressed', 'true');
  const sweep = configuration.getByRole('button', { name: 'Перебрать входы' });
  expect(await constant.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(
    await sweep.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  const value = configuration.getByRole('textbox', { name: `Значение входа ${input}` });
  await value.fill('0x2');
  await expect(value).toHaveValue('0x2');

  for (const group of [toolbar, configuration, configuration.getByRole('tablist')]) {
    expect(await group.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
      1,
    );
  }
  const next = (await configuration
    .getByRole('button', { name: 'Посмотреть шаги' })
    .boundingBox())!;
  const run = (await configuration
    .getByRole('button', { name: 'Запустить сценарий' })
    .boundingBox())!;
  expect(next.y).toBeCloseTo(run.y);
  expect(next.x + next.width).toBeLessThan(run.x);
  expect(run.x + run.width).toBeLessThanOrEqual(320);
  expect(run.height).toBeGreaterThanOrEqual(44);
});

test('a module without inputs can be simulated from the narrow scenario panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await openSimulation(page, 'module top(output y); assign y = 1; endmodule');
  await expect(panel.getByText('В модуле нет входов.', { exact: false })).toBeVisible();
  const toggle = panel.getByRole('button', { name: 'Параметры симуляции', exact: true });
  await toggle.click();
  const configuration = panel.getByRole('complementary', { name: 'Сценарий симуляции' });
  await expect(configuration.getByRole('button', { name: /Все комбинации входов/ })).toBeDisabled();
  const manual = configuration.getByRole('button', { name: /Свои изменения входов/ });
  await expect(manual).toBeDisabled();
  await expect(manual).toBeInViewport({ ratio: 0.99 });
  await configuration.getByRole('tab', { name: 'Обзор', exact: true }).press('Escape');
  await expect(configuration).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  const run = configuration.getByRole('button', { name: 'Запустить сценарий', exact: true });
  await expect(run).toBeInViewport();
  await run.click();
  await expect(panel.locator('.waveform-track-svg').first()).toBeVisible({ timeout: 60_000 });
});
