import { expect, test, type Page } from '@playwright/test';
import type { Project } from '../shared/types';

const initialSource = 'module top(input a, output y); assign y=~a; endmodule';
async function openProject(page: Page, tab = 'code') {
  const project: Project = {
    name: 'workspace-reliability',
    board: 'tangnano20k',
    top: 'top',
    files: [
      { name: 'top.v', content: initialSource },
      { name: 'first.cst', content: 'IO_LOC "a" 87;\nIO_LOC "y" 15;\n' },
      { name: 'second.cst', content: 'IO_LOC "a" 87;\nIO_LOC "y" 16;\n' },
    ],
  };
  await page.addInitScript((value) => {
    if (!location.search.includes('project='))
      localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=' + tab + '&lang=ru');
  await expect(page.locator('.project-switcher')).toHaveText(project.name);
}

async function replaceSource(page: Page, source: string) {
  const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.press('Control+A');
  await page.keyboard.insertText(source);
}

test('language switch commits the most recent editor input before reload', async ({ page }) => {
  await openProject(page);
  const id = new URL(page.url()).searchParams.get('project');
  expect(id).toBeTruthy();
  await replaceSource(page, initialSource + ' // language-saved');
  await page.locator('.sh-lang').click();
  await expect(page.locator('.sh-lang')).toHaveText('RU');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('language-saved');
  expect(new URL(page.url()).searchParams.get('project')).toBe(id);
});

test('a rejected save leaves the editor and language intact', async ({ page }) => {
  await openProject(page);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'projects') throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await replaceSource(page, initialSource + ' // recover-me');
  await page.locator('.sh-lang').click();
  await expect(page.locator('.error-notice')).toBeVisible();
  await expect(page.locator('.sh-lang')).toHaveText('EN');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('recover-me');
});

for (const missingAt of ['status', 'cancel']) {
  test(
    'missing build on ' + missingAt + ' releases the busy state and allows a new build',
    async ({ page }) => {
      const id = '7627ce02-a2e5-4a64-b120-242086c27e4f';
      const queued = {
        id,
        status: 'queued',
        stage: 'queued',
        top: 'top',
        startedAt: new Date().toISOString(),
        logs: '',
        diagnostics: [],
      };
      await page.route('**/api/builds', (route) => route.fulfill({ json: queued }), { times: 1 });
      await page.route('**/api/builds/' + id + '/**', (route) => {
        if (missingAt === 'cancel' && route.request().method() === 'GET')
          return route.fulfill({ json: { ...queued, logReset: false, nextLogOffset: 0 } });
        return route.fulfill({ status: 404, json: { error: 'Job expired' } });
      });
      await openProject(page);
      const start = page.getByRole('button', { name: 'Синтезировать', exact: true });
      await start.click();
      if (missingAt === 'cancel')
        await page.getByRole('button', { name: 'Остановить', exact: true }).click();
      await expect(page.locator('.error-notice')).toContainText('Сборка больше недоступна');
      await expect(page.getByRole('button', { name: 'Создать проект', exact: true })).toBeEnabled();
      expect(await page.evaluate(() => sessionStorage.getItem('yosis.build.v1'))).toBeNull();
      await start.click();
      await expect(page.locator('#tab-rtl')).toHaveAccessibleName(/^RTL · Готово/, {
        timeout: 60000,
      });
    },
  );
}

test('a failed Lab compile stops the previous design until corrected', async ({ page }) => {
  await openProject(page, 'virtual');
  const clock = page.locator('.lab-status b');
  const pause = page.locator('.lab-toolbar').getByRole('button', { name: 'Пауза', exact: true });
  await expect(pause).toBeEnabled({ timeout: 60000 });
  await expect(clock).toBeVisible();
  await page.locator('#tab-code').click();
  await replaceSource(page, 'module top(input a, output y); assign y = ; endmodule');
  await page.locator('#tab-virtual').click();
  await expect(page.locator('.lab-problem')).toContainText('Схема не запущена', { timeout: 30000 });
  await expect(clock).toHaveCount(0);
  await expect(pause).toBeDisabled();
  await page.locator('#tab-code').click();
  await replaceSource(page, initialSource);
  await page.locator('#tab-virtual').click();
  await expect(pause).toBeEnabled({ timeout: 30000 });
  await expect(page.locator('.lab-problem')).toHaveCount(0);
  await expect(clock).toBeVisible();
});

test('Chip, Connect and Pins use the same placement selection across tabs and reloads', async ({
  page,
}) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Синтезировать', exact: true }).click();
  await expect(page.locator('#tab-rtl')).toHaveAccessibleName(/^RTL · Готово/, { timeout: 60000 });
  const chip = page.locator('#tab-chip');
  if (!(await chip.isVisible())) await page.locator('.sh-tab-group-toggle').click();
  await chip.click();
  await page.getByRole('button', { name: 'Разместить и собрать', exact: true }).click();
  const artifact = page.locator('.physical-job-status a[href$="design.fs"]');
  await expect(artifact).toBeVisible({ timeout: 90000 });
  const original = await artifact.getAttribute('href');
  const cst = page.getByLabel('Файл ограничений для размещения');
  const frequency = page.getByLabel('Целевая частота');
  await frequency.fill('54');
  await expect(artifact).toHaveCount(0);
  await expect(chip).toHaveAccessibleName(/Нужна новая сборка/);
  await frequency.fill('27');
  await expect(artifact).toHaveAttribute('href', original!);
  await cst.selectOption('second.cst');
  await expect(artifact).toHaveCount(0);
  await expect(page.locator('.physical-job-status')).toContainText('first.cst');
  await page.locator('#tab-board').click();
  await expect(page.locator('.programming-artifact')).toContainText('другие ограничения');
  await expect(page.locator('.programming-artifact.is-ready')).toHaveCount(0);
  await page.locator('#tab-constraints').click();
  const selected = page.getByLabel('Файл назначений');
  await expect(selected).toHaveValue('second.cst');
  const pin = page.getByRole('button', { name: 'Вывод для y', exact: true });
  await expect(pin).toContainText('16');
  await chip.click();
  await page.reload();
  await expect(cst).toHaveValue('second.cst');
  await expect(page.locator('.physical-job-status')).toContainText('first.cst');
  await expect(artifact).toHaveCount(0);
  await page.locator('#tab-constraints').click();
  await selected.selectOption('first.cst');
  await expect(pin).toContainText('15');
  await chip.click();
  await expect(artifact).toHaveAttribute('href', original!);
  await page.locator('#tab-board').click();
  await expect(page.locator('.programming-artifact.is-ready')).toBeVisible({ timeout: 20000 });
});
