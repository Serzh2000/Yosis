import { expect, test, type Page } from '@playwright/test';
import { LAB_LAYOUT_VERSION } from '../shared/project-backup';
import type { Project } from '../shared/types';
import { STORAGE_KEYS } from '../src/lib/storage';

const projectSwitcher = (page: Page) => page.locator('.project-switcher');
const source = 'module top(input a, output y); assign y = ~a; endmodule';
const project = (name: string): Project => ({
  name,
  board: 'tangnano20k',
  top: 'top',
  files: [{ name: 'top.v', content: source }],
});
const bench = {
  version: LAB_LAYOUT_VERSION,
  parts: [{ uid: 'led1', def: 'led', x: 120, y: 20, turn: 0, opts: {} }],
  wires: [],
};

async function seedLegacy(page: Page, data: Project, withBench = false) {
  await page.addInitScript(
    ({ data, currentKey, bench, benchKey }) => {
      if (sessionStorage.getItem('project-persistence-seeded')) return;
      localStorage.setItem(currentKey, JSON.stringify(data));
      if (benchKey) localStorage.setItem(benchKey, JSON.stringify(bench));
      sessionStorage.setItem('project-persistence-seeded', 'yes');
    },
    {
      data,
      currentKey: STORAGE_KEYS.legacyCurrentProject,
      bench,
      benchKey: withBench ? STORAGE_KEYS.labLayout(data.name) : undefined,
    },
  );
}

function storedProjectState(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{
        projects: Project[];
        benches: { id: string; layout: typeof bench; revision: string }[];
        current: string | undefined;
        migrated: boolean | undefined;
      }>((resolve, reject) => {
        const open = indexedDB.open('yosis.projects.v2');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['projects', 'meta', 'benches']);
          const projects = tx.objectStore('projects').getAll();
          const benches = tx.objectStore('benches').getAll();
          const current = tx.objectStore('meta').get('current');
          const migrated = tx.objectStore('meta').get('migrated');
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            resolve({
              projects: projects.result.map(({ project }) => project),
              benches: benches.result,
              current: current.result,
              migrated: migrated.result,
            });
          };
        };
      }),
  );
}

async function openLibrary(page: Page) {
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: 'Мои проекты', exact: true }).click();
  return hub;
}

function importProject(page: Page, name: string, withBench = false) {
  const input = page.locator('input[accept=".json,application/json"]');
  return input.setInputFiles({
    name: name + '.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ ...project(name), ...(withBench ? { labBench: bench } : {}) }),
    ),
  });
}

for (const overlap of [false, true]) {
  test(
    overlap
      ? 'a slower import stays in the library while the latest selection stays open'
      : 'a delayed import saves edits made after its first flush',
    async ({ page }) => {
      await seedLegacy(page, project('Starting project'));
      await page.goto('/?tab=code&lang=ru');
      await expect(projectSwitcher(page)).toHaveText('Starting project');
      const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
      await expect(editor).toBeVisible();

      // Hold the autosave timer so the switch itself must flush the late edit.
      await page.evaluate(() => {
        const browser: Window = window;
        const setTimeout = browser.setTimeout.bind(browser);
        browser.setTimeout = (handler, delay, ...args) =>
          setTimeout(handler, delay === 350 ? 60_000 : delay, ...args);
      });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const catalog = '**/assets/catalog-*.js';
      const requested = page.waitForRequest(catalog);
      await page.route(catalog, async (route) => {
        await gate;
        await route.continue();
      });
      try {
        await importProject(page, 'First import', true);
        await requested;
        await editor.press('Control+End');
        await page.keyboard.insertText(' // last edit');
        await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('last edit');
        const old = (await storedProjectState(page)).projects.find(
          ({ name }) => name === 'Starting project',
        );
        expect(old?.files[0].content).toBe(source);
        if (overlap) {
          await importProject(page, 'Second import');
          await expect(projectSwitcher(page)).toHaveText('Second import');
        }
      } finally {
        release();
      }
      const selectedName = overlap ? 'Second import' : 'First import';
      await expect
        .poll(async () => {
          const { projects, current, benches } = await storedProjectState(page);
          const first = projects.find(({ name }) => name === 'First import');
          return {
            current: projects.find(({ id }) => id === current)?.name,
            previousSource: projects.find(({ name }) => name === 'Starting project')?.files[0]
              .content,
            importedBench: benches.find(({ id }) => id === first?.id)?.layout,
          };
        })
        .toEqual({
          current: selectedName,
          previousSource: source + ' // last edit',
          importedBench: bench,
        });
      await expect(projectSwitcher(page)).toHaveText(selectedName);
      const library = await openLibrary(page);
      await expect(library.getByRole('button', { name: 'Открыть Starting project' })).toBeVisible();
      await expect(library.getByRole('button', { name: 'Открыть First import' })).toBeVisible();
      if (overlap)
        await expect(library.getByRole('button', { name: 'Открыть Second import' })).toBeVisible();
      await expect(
        library.getByRole('button', { name: `Открыть ${selectedName}` }),
      ).toHaveAttribute('aria-current', 'true');
    },
  );
}

test('a delete confirmation cannot erase lab changes saved in a second tab', async ({
  page,
  context,
}) => {
  await context.route('**/api/lab', (route) => route.fulfill({ status: 503 }));
  const name = 'Shared project';
  await seedLegacy(page, project(name));
  await page.goto('/?tab=code&lang=ru');
  await expect(projectSwitcher(page)).toHaveText(name);
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  const id = new URL(page.url()).searchParams.get('project');
  const second = await context.newPage();
  await second.goto(`/?tab=virtual&lang=ru&project=${id}`);
  const addLed = second.getByRole('button', { name: 'Добавить деталь: Светодиод', exact: true });
  await expect(addLed).toBeVisible();
  const library = await openLibrary(page);
  const startDelete = library.getByRole('button', { name: `Удалить ${name}`, exact: true });
  const confirmDelete = library.getByRole('button', { name: 'Удалить проект', exact: true });
  await startDelete.click();
  await expect(library.getByText(/Исходники и стол лаборатории/)).toBeVisible();

  await addLed.click();
  await expect
    .poll(async () =>
      (await storedProjectState(second)).benches[0]?.layout.parts.map(({ def }) => def),
    )
    .toContain('led');
  await confirmDelete.click();
  await expect(library.getByRole('alert')).toContainText(
    'Стол лаборатории изменён или удалён в другой вкладке.',
  );
  expect((await storedProjectState(second)).projects.map(({ id }) => id)).toContain(id);
  expect(
    (await storedProjectState(second)).benches[0].layout.parts.map(({ def }) => def),
  ).toContain('led');
  await library.getByRole('button', { name: 'Отмена', exact: true }).click();
  await startDelete.click();
  await confirmDelete.click();
  await expect.poll(async () => (await storedProjectState(second)).benches).toEqual([]);
});

test('a failed migration chunk leaves the legacy project and bench available on reload', async ({
  page,
}) => {
  const name = 'Legacy project';
  await seedLegacy(page, project(name), true);
  const migrate = '**/assets/migrate-*.js';
  const failed = page.waitForEvent('requestfailed', (request) =>
    /\/migrate-[^/]+\.js/.test(request.url()),
  );
  await page.route(migrate, (route) => route.abort());
  await page.goto('/?tab=code&lang=ru');
  await failed;
  expect((await storedProjectState(page)).migrated).toBeUndefined();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.labLayout(name)),
  ).not.toBeNull();

  await page.unroute(migrate);
  await page.reload();
  await expect(projectSwitcher(page)).toHaveText(name);
  const restored = await storedProjectState(page);
  expect(restored.migrated).toBe(true);
  expect(restored.benches).toEqual([
    { id: restored.current, revision: expect.any(String), layout: bench },
  ]);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.labLayout(name)),
  ).toBeNull();
});

test('reopening the active project reads the source and bench saved in another tab', async ({
  page,
  context,
}) => {
  await context.route('**/api/lab', (route) => route.fulfill({ status: 503 }));
  const name = 'Shared active project';
  await seedLegacy(page, project(name), true);
  await page.goto('/?tab=virtual&lang=ru');
  const addRgb = (current: Page) =>
    current.getByRole('button', { name: 'Добавить деталь: RGB-светодиод', exact: true });
  await expect(addRgb(page)).toBeVisible();
  const originalId = new URL(page.url()).searchParams.get('project');
  expect(originalId).toBeTruthy();

  const other = await context.newPage();
  await other.goto(page.url());
  await addRgb(other).click();
  await other.getByRole('tab', { name: /^Код/ }).click();
  const editor = other.getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.press('Control+End');
  await other.keyboard.insertText(' // updated from another tab');
  await expect
    .poll(async () => {
      const { projects, benches } = await storedProjectState(other);
      return [
        projects.find(({ id }) => id === originalId)?.files[0].content,
        benches.find(({ id }) => id === originalId)?.layout.parts.map(({ def }) => def),
      ];
    })
    .toEqual([source + ' // updated from another tab', ['led', 'rgb']]);

  const library = await openLibrary(page);
  await library.getByRole('button', { name: `Открыть ${name}`, exact: true }).click();
  await expect(library).toBeHidden();
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText(
    'updated from another tab',
  );
  expect(new URL(page.url()).searchParams.get('project')).toBe(originalId);
  await page.getByRole('tab', { name: /^Лаборатория/ }).click();
  const addLed = page.getByRole('button', { name: 'Добавить деталь: Светодиод', exact: true });
  await addLed.click();
  await expect
    .poll(async () =>
      (await storedProjectState(page)).benches
        .find(({ id }) => id === originalId)
        ?.layout.parts.map(({ def }) => def),
    )
    .toEqual(['led', 'rgb', 'led']);
});

test('storage recovery keeps a lab-only edit on the temporary project', async ({ page }) => {
  await page.route('**/api/lab', (route) => route.fulfill({ status: 503 }));
  const name = 'Previously saved project';
  await seedLegacy(page, project(name), true);
  await page.goto('/?tab=code&lang=ru');
  await expect(projectSwitcher(page)).toHaveText(name);
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  const originalId = new URL(page.url()).searchParams.get('project');
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    let blocked = true;
    window.addEventListener('restore-project-db', () => (blocked = false), { once: true });
    indexedDB.open = (name, version) => {
      if (blocked && name === 'yosis.projects.v2') throw new DOMException('Temporary DB failure');
      return open(name, version);
    };
  });
  await page.goto('/?tab=virtual&lang=ru');
  const addRgb = page.getByRole('button', {
    name: 'Добавить деталь: RGB-светодиод',
    exact: true,
  });
  await expect(addRgb).toBeVisible();
  const draftId = new URL(page.url()).searchParams.get('project');
  expect(draftId).toBeTruthy();
  expect(draftId).not.toBe(originalId);
  await addRgb.click();
  await page.evaluate(() => window.dispatchEvent(new Event('restore-project-db')));
  await expect
    .poll(async () => {
      const { current, projects, benches } = await storedProjectState(page);
      return {
        current,
        hasDraftSource: projects.some(({ id }) => id === draftId),
        savedParts: benches.find(({ id }) => id === originalId)?.layout.parts.map(({ def }) => def),
        draftParts: benches.find(({ id }) => id === draftId)?.layout.parts.map(({ def }) => def),
      };
    })
    .toEqual({
      current: originalId,
      hasDraftSource: true,
      savedParts: ['led'],
      draftParts: ['breadboard', 'rgb'],
    });
  expect(new URL(page.url()).searchParams.get('project')).toBe(draftId);
});

test('Studio requests a leave warning while a source edit is unsaved', async ({ page }) => {
  await seedLegacy(page, project('Source recovery'));
  await page.goto('/?tab=code&lang=ru');
  await expect(projectSwitcher(page)).toHaveText('Source recovery');
  const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
  await expect(editor).toBeVisible();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    document.documentElement.dataset.rejectSourceWrite = 'true';
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'projects' && document.documentElement.dataset.rejectSourceWrite)
        throw new DOMException('Storage is full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await editor.press('Control+End');
  await page.keyboard.insertText(' // unsaved source');
  const status = page.locator('.app-statusbar');
  await expect(status).toContainText('Ошибка сохранения');
  const warns = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await warns()).toBe(true);
  await page.evaluate(() => delete document.documentElement.dataset.rejectSourceWrite);
  await editor.press('Control+s');
  await expect(status).toContainText('Изменения сохранены в браузере');
  expect(await warns()).toBe(false);
  expect((await storedProjectState(page)).projects[0].files[0].content).toBe(
    source + ' // unsaved source',
  );
});

test('renaming the active project persists independently of a failed bench save', async ({
  page,
}) => {
  await page.route('**/api/lab', (route) => route.fulfill({ status: 503 }));
  const name = 'Name before saving';
  await seedLegacy(page, project(name), true);
  await page.goto('/?tab=virtual&lang=ru');
  const addRgb = page.getByRole('button', {
    name: 'Добавить деталь: RGB-светодиод',
    exact: true,
  });
  await expect(addRgb).toBeVisible();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'benches') throw new DOMException('Storage is full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await addRgb.click();
  const status = page.locator('.app-statusbar');
  await expect(status).toContainText('Стол лаборатории не сохранён');
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: 'Текущий проект', exact: true }).click();
  await hub.getByLabel('Название проекта', { exact: true }).fill('Renamed active project');
  await hub.getByRole('button', { name: 'Сохранить название', exact: true }).click();
  await expect(hub.getByText('Название сохранено.', { exact: true })).toBeVisible();
  const { projects, benches } = await storedProjectState(page);
  expect(projects[0].name).toBe('Renamed active project');
  expect(benches[0].layout).toEqual(bench);
  await hub.getByRole('button', { name: 'Закрыть проекты', exact: true }).click();
  await expect(projectSwitcher(page)).toHaveText('Renamed active project');
  await expect(status).toContainText('Стол лаборатории не сохранён');
});
