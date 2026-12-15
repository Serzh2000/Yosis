import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Project } from '../shared/types';
import { boards, primerBoardIds, megaBoardIds } from '../shared/boards';

for (const board of [...primerBoardIds, ...megaBoardIds, 'tangnano'] as const) {
  const profile = boards[board];
  test(
    profile.name + ' creates a blink project, opens its package map and restores the board',
    async ({ page }, info) => {
      await page.goto('/?tab=code&lang=ru');
      await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
      const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
      await hub.getByRole('button', { name: /^Sipeed Tang Nano/ }).click();
      await hub.getByLabel('Модель платы').selectOption(board);
      await expect(hub).toContainText(profile.clockMHz + ' МГц');
      await hub.getByRole('button', { name: 'Далее', exact: true }).click();
      const rows = hub.getByRole('table').getByRole('row');
      await expect(rows).toHaveCount(profile.leds.length + 2);
      for (const [i, location] of [profile.clock, ...profile.leds].entries())
        await expect(
          rows
            .nth(i + 1)
            .getByRole('cell')
            .nth(1),
        ).toHaveText(location);
      await page.screenshot({ path: info.outputPath('wizard.png') });
      await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
      await expect(hub).toHaveCount(0);
      await page.getByRole('tab', { name: /^Выводы/ }).click();
      const pin = page.getByRole('button', { name: 'Вывод для clk', exact: true });
      await expect(pin).toContainText(profile.clock);
      await expect(page.locator('[data-package-pin="' + profile.leds[0] + '"]')).toBeVisible();
      const hint = page.locator('.pin-package .canvas-hint');
      const surface = page.locator('.pin-package > svg');
      expect((await hint.boundingBox())!.y).toBeGreaterThanOrEqual(
        await surface.evaluate((el) => el.getBoundingClientRect().bottom),
      );
      await page.screenshot({ path: info.outputPath('pins.png') });
      await page.reload();
      await expect(pin).toContainText(profile.clock);
      await expect(page.locator('.app-statusbar')).toContainText(profile.name);
    },
  );
  test(
    profile.name + ' in the lab responds to the last button and displays package addresses',
    async ({ page }, info) => {
      const issues: string[] = [];
      page.on('pageerror', (error) => issues.push(error.message));
      const input = profile.buttons.at(-1)!;
      const output = profile.leds[0];
      const project: Project = {
        board,
        name: 'primer-buttons',
        top: 'top',
        files: [
          {
            name: 'top.v',
            content:
              'module top(input wire key, output wire led); assign led = ' +
              (profile.ledsActiveLow === profile.buttonsActiveLow ? '' : '~') +
              'key; endmodule',
          },
          {
            name: 'board.cst',
            content: 'IO_LOC "key" ' + input + ';\nIO_LOC "led" ' + output + ';\n',
          },
        ],
      };
      await page.addInitScript((value) => {
        localStorage.setItem('yosis.current.v1', JSON.stringify(value));
      }, project);
      await page.goto('/?tab=virtual&lang=ru');
      const lab = page.locator('.lab-workspace');
      const key = lab.getByRole('button', { name: 'S' + profile.buttons.length, exact: true });
      await expect(key).toBeEnabled({ timeout: 60000 });
      const panel = lab.getByRole('region', { name: profile.name, exact: true });
      await expect(panel).toContainText(profile.clockMHz + ' МГц · вывод ' + profile.clock);
      const meters = panel.getByRole('meter');
      await expect(meters).toHaveCount(profile.leds.length);
      const led = meters.first();
      await expect(led).toHaveAccessibleName(new RegExp('вывод ' + output + '$'));
      await expect(led).toHaveAttribute('aria-valuenow', '0');
      await expect(lab.locator('canvas').first()).toBeVisible();
      await key.hover();
      await page.mouse.down();
      try {
        await expect(led).toHaveAttribute('aria-valuenow', '100');
        await page.screenshot({ path: info.outputPath('lab.png') });
      } finally {
        await page.mouse.up();
      }
      await expect(led).toHaveAttribute('aria-valuenow', '0');
      await expect(lab.locator('.lab-board-uart')).toHaveCount(profile.uart ? 1 : 0);
      expect(issues).toEqual([]);
    },
  );
}

for (const target of ['tangprimer20klite', 'tangconsole138k'] as const)
  test(
    'Gowin imports narrow the ' + target + ' choice to its two carriers',
    async ({ page }, info) => {
      const dir = info.outputPath('primer-import');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'top.v'), 'module top(input a,output b); assign b=a; endmodule');
      await writeFile(
        join(dir, 'project.gprj'),
        '<Project><Device pn="' + boards[target].device + '"/><File path="top.v"/></Project>',
      );
      await page.goto('/?tab=code&lang=ru');
      await page.locator('input[webkitdirectory]').setInputFiles(dir);
      const choice = page.getByRole('dialog', { name: 'Выберите плату Tang' });
      await expect(choice.getByRole('listitem')).toHaveCount(2);
      const previousProject = new URL(page.url()).searchParams.get('project');
      await choice.getByRole('button', { name: new RegExp(boards[target].name) }).click();
      await expect(page.locator('.app-statusbar')).toContainText(boards[target].name);
      const currentProject = new URL(page.url()).searchParams.get('project');
      expect(currentProject).toBeTruthy();
      expect(currentProject).not.toEqual(previousProject);
      await page.reload();
      await expect(page.locator('.app-statusbar')).toContainText(boards[target].name);
    },
  );

for (const target of ['tangprimer25k', 'tangmega138k'] as const)
  test(
    boards[target].name + ' downloads a 50 MHz build through the external programmer panel',
    async ({ page }, info) => {
      test.setTimeout(360000);
      await page.goto('/?tab=code&lang=ru');
      await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
      const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
      await hub.getByRole('button', { name: /^Sipeed Tang Nano/ }).click();
      await hub.getByLabel('Модель платы').selectOption(target);
      await hub.getByRole('button', { name: 'Далее', exact: true }).click();
      await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
      await expect(hub).toHaveCount(0);
      if (!(await page.locator('#tab-board').isVisible()))
        await page.locator('.sh-tab-group-toggle').click();
      await page.locator('#tab-board').click();
      const panel = page.locator('.board-workspace');
      await expect(panel).toContainText('Такт 50 МГц');
      await expect(panel.locator('.programming-panel')).toHaveCount(0);
      await panel.getByRole('button', { name: 'Открыть «Кристалл»' }).click();
      await expect(page.getByLabel('Целевая частота')).toHaveValue('50');
      await page.getByRole('button', { name: 'Синтезировать', exact: true }).first().click();
      await expect(page.locator('#tab-rtl')).toHaveAccessibleName(/^RTL · Готово/, {
        timeout: 60_000,
      });
      await page.locator('#tab-chip').click();
      const place = page.getByRole('button', { name: 'Разместить и собрать', exact: true });
      await expect(place).toBeEnabled({ timeout: 30_000 });
      await place.click();
      await expect(page.locator('.physical-job-status a[href$="design.fs"]')).toBeVisible({
        timeout: 250_000,
      });
      await page.locator('#tab-board').click();
      const file = panel.locator('.programming-artifact.is-ready a[download]');
      await expect(file).toBeVisible();
      await page.screenshot({ path: info.outputPath('ready.png') });
      const download = page.waitForEvent('download');
      await file.click();
      const fs = await readFile(await (await download).path(), 'utf8');
      const commands = fs
        .slice(0, 4096)
        .split(/\r?\n/)
        .filter((line) => /^[01]+$/.test(line));
      expect(Number.parseInt(commands[3].slice(-32), 2)).toBe(
        target === 'tangprimer25k' ? 0x0001281b : 0x0001081b,
      );
    },
  );
