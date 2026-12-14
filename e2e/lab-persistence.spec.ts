import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const statusBar = (page: Page) => page.locator('.app-statusbar');
const lab = (page: Page) => page.getByRole('region', { name: 'Лаборатория', exact: true }).last();
const addPart = (page: Page, title: string) =>
  lab(page)
    .getByRole('button', { name: `Добавить деталь: ${title}`, exact: true })
    .click();

async function savedParts(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const id = new URL(location.href).searchParams.get('project');
        const open = indexedDB.open('yosis.projects.v2');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('benches').objectStore('benches').get(id!);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            db.close();
            const parts = read.result?.layout?.parts ?? [];
            resolve(parts.map((part: { def: string }) => part.def));
          };
        };
      }),
  );
}

test.beforeEach(async ({ context }) => {
  // The storage contract does not depend on a compiled design or the FPGA toolchain.
  await context.route('**/api/lab', (route) =>
    route.fulfill({ status: 503, json: { error: 'Lab compilation mocked for storage test.' } }),
  );
});

async function openBench(page: Page, url = '/?tab=virtual&lang=ru') {
  await page.goto(url);
  await expect(
    lab(page).getByRole('button', { name: 'Добавить деталь: Светодиод', exact: true }),
  ).toBeVisible();
  await expect(statusBar(page)).toContainText('Изменения сохранены в браузере');
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
}

test('a stale tab keeps its draft and cannot overwrite a saved lab bench', async ({
  page,
  context,
}) => {
  await openBench(page);
  const second = await context.newPage();
  await openBench(second, page.url());
  await addPart(page, 'Светодиод');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led']);
  await addPart(second, 'RGB-светодиод');
  await expect(
    lab(second).getByText('Стол лаборатории изменён или удалён в другой вкладке.'),
  ).toBeVisible();
  await expect(statusBar(second)).toContainText('Стол лаборатории не сохранён');
  expect(await savedParts(second)).toEqual(['breadboard', 'led']);

  const download = second.waitForEvent('download');
  await lab(second).getByRole('button', { name: 'Скачать черновик проекта' }).click();
  const file = await (await download).path();
  const json = await readFile(file!);
  const draft = JSON.parse(json.toString('utf8'));
  expect(draft.labBench.parts.map((part: { def: string }) => part.def)).toEqual([
    'breadboard',
    'rgb',
  ]);

  await lab(second)
    .getByRole('button', { name: 'Отбросить черновик и открыть сохранённый стол' })
    .click();
  await expect(statusBar(second)).toContainText('Изменения сохранены в браузере');
  await addPart(second, 'RGB-светодиод');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led', 'rgb']);

  const originalId = new URL(second.url()).searchParams.get('project');
  await second.locator('input[accept=".json,application/json"]').setInputFiles({
    name: 'bench-backup.json',
    mimeType: 'application/json',
    buffer: json,
  });
  await expect.poll(() => new URL(second.url()).searchParams.get('project')).not.toBe(originalId);
  await expect.poll(() => savedParts(second)).toEqual(['breadboard', 'rgb']);
  expect(await savedParts(page)).toEqual(['breadboard', 'led', 'rgb']);
});

test('project export includes the saved bench and offers source recovery when storage fails', async ({
  page,
}) => {
  await openBench(page);
  await addPart(page, 'Светодиод');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led']);
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: 'Текущий проект', exact: true }).click();
  const backup = hub.getByRole('button', { name: 'Экспорт проекта JSON' });
  const sources = hub.getByRole('button', { name: 'Скачать исходники без стола лаборатории' });
  const fullDownload = page.waitForEvent('download');
  await backup.click();
  const full = JSON.parse(await readFile(await (await fullDownload).path(), 'utf8'));
  expect(full.labBench.parts.map((part: { def: string }) => part.def)).toEqual([
    'breadboard',
    'led',
  ]);
  await expect(sources).toBeHidden();

  await page.evaluate(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === 'yosis.projects.v2') throw new DOMException('Storage unavailable');
      return open(name, version);
    };
  });
  await backup.click();
  await expect(hub.getByRole('alert')).toContainText('Storage unavailable');
  const sourceDownload = page.waitForEvent('download');
  await sources.click();
  const partial = await sourceDownload;
  expect(partial.suggestedFilename()).toMatch(/-sources\.json$/);
  const recovered = JSON.parse(await readFile(await partial.path(), 'utf8'));
  expect(recovered.files).toEqual(full.files);
  expect(recovered.labBench).toBeUndefined();
});

test('server sync restores the lab bench into an independent local project', async ({ page }) => {
  const name = `lab-sync-${Date.now()}`;
  await page.addInitScript((name) => {
    localStorage.setItem(
      'yosis.current.v1',
      JSON.stringify({
        name,
        board: 'tangnano20k',
        top: 'top',
        files: [{ name: 'top.v', content: 'module top(output led); assign led = 1; endmodule' }],
      }),
    );
  }, name);
  await openBench(page);
  const original = new URL(page.url()).searchParams.get('project');
  await addPart(page, 'Светодиод');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led']);
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: 'Синхронизация', exact: true }).click();
  await hub.getByRole('button', { name: `Сохранить «${name}» на сервере`, exact: true }).click();
  await expect(hub.getByText('Проект сохранён на сервере.', { exact: true })).toBeVisible();
  await hub.getByRole('button', { name: `Открыть локальную копию «${name}»`, exact: true }).click();
  await expect(hub).toBeHidden();
  await expect.poll(() => new URL(page.url()).searchParams.get('project')).not.toBe(original);
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led']);
});

test('a full browser store reports the lab edit as unsaved and can retry it', async ({ page }) => {
  await openBench(page);
  await addPart(page, 'Светодиод');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led']);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    document.documentElement.dataset.benchQuota = 'full';
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'benches' && document.documentElement.dataset.benchQuota === 'full')
        throw new DOMException('Storage is full.', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  await addPart(page, 'RGB-светодиод');
  await expect(
    lab(page).getByText('Не удалось сохранить или открыть стол лаборатории.'),
  ).toBeVisible();
  await expect(statusBar(page)).toContainText('Стол лаборатории не сохранён');
  expect(await savedParts(page)).toEqual(['breadboard', 'led']);

  await page.evaluate(() => delete document.documentElement.dataset.benchQuota);
  await lab(page).getByRole('button', { name: 'Повторить сохранение или загрузку стола' }).click();
  await expect(statusBar(page)).toContainText('Изменения сохранены в браузере');
  await expect.poll(() => savedParts(page)).toEqual(['breadboard', 'led', 'rgb']);
});
