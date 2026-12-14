import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { BuildResult, Project, ToolchainStatus } from '../shared/types';
import { crlfMemoryProject } from '../tests/fixtures/memory-backup';
import { corpus } from '../tests/rtl-gowin-corpus';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Editor content', exact: true });
const editorFile = (page: Page) => page.locator('.editor-file-name:visible');
const currentProjectId = (page: Page) => new URL(page.url()).searchParams.get('project');

function importProject(page: Page, buffer: Buffer) {
  return page.locator('input[accept=".json,application/json"]').setInputFiles({
    name: 'project.json',
    mimeType: 'application/json',
    buffer,
  });
}

async function openSourceProject(page: Page, files: Project['files']) {
  const project: Project = {
    name: 'Source navigation',
    board: 'tangnano20k',
    top: 'top',
    files,
  };
  await page.goto('/?tab=code&lang=ru');
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  await importProject(page, Buffer.from(JSON.stringify(project)));
  await expect(page.locator('.project-switcher')).toHaveText(project.name);
  await expect(editorFile(page)).toHaveText(files[0].name);
  await expect(editor(page)).toBeVisible();
}

function savedFiles(page: Page) {
  const id = currentProjectId(page);
  if (!id) return Promise.resolve([]);
  return page.evaluate(
    (key) =>
      new Promise<Project['files']>((resolve, reject) => {
        const open = indexedDB.open('yosis.projects.v2');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction('projects').objectStore('projects').get(key);
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result?.project.files ?? []);
          };
        };
      }),
    id,
  );
}

test('a JSON backup over 3 MiB exports and reimports the exact CRLF memory files', async ({
  page,
}) => {
  const project = crlfMemoryProject();
  await page.goto('/?tab=code&lang=ru');
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  const original = Buffer.from(JSON.stringify(project, null, 2));
  expect(original.byteLength).toBeGreaterThan(3 * 1024 * 1024);
  await importProject(page, original);
  await expect(page.locator('.project-switcher')).toHaveText(project.name);
  await expect.poll(() => savedFiles(page)).toEqual(project.files);
  const firstId = currentProjectId(page);

  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = page.getByRole('dialog', { name: 'Проекты', exact: true });
  await hub.getByRole('button', { name: 'Текущий проект', exact: true }).click();
  const download = page.waitForEvent('download');
  await hub.getByRole('button', { name: 'Экспорт проекта JSON', exact: true }).click();
  const backup = await readFile(await (await download).path());
  expect(backup.byteLength).toBeGreaterThan(3 * 1024 * 1024);
  await hub.getByRole('button', { name: 'Закрыть проекты', exact: true }).click();
  await importProject(page, backup);
  await expect.poll(() => currentProjectId(page)).not.toBe(firstId);
  await expect.poll(() => savedFiles(page)).toEqual(project.files);
});

test('binary and hexadecimal memory files are editable without modifying HDL', async ({ page }) => {
  const source = 'module top; endmodule';
  await openSourceProject(page, [
    { name: 'top.v', content: source },
    { name: 'rom.mem', content: '01\n10\n' },
    { name: 'rtl/rom.hex', content: 'FF\n' },
  ]);
  await page.getByRole('button', { name: 'Файлы проекта', exact: true }).click();
  for (const [file, oldValue, replacement] of [
    ['rom.mem', '01', '11\n00\n'],
    ['rtl/rom.hex', 'FF', 'A5\n'],
  ]) {
    await page.getByRole('button', { name: `Открыть ${file}`, exact: true }).click();
    await expect(editorFile(page)).toHaveText(file);
    await expect(page.locator('.monaco-editor .view-lines').first()).toContainText(oldValue);
    await editor(page).press('Control+A');
    await page.keyboard.insertText(replacement);
  }
  await expect
    .poll(() => savedFiles(page))
    .toEqual([
      { name: 'top.v', content: source },
      { name: 'rom.mem', content: '11\n00\n' },
      { name: 'rtl/rom.hex', content: 'A5\n' },
    ]);
});

test('an extracted enable links to its register, with a matching cursor and status line', async ({
  page,
}) => {
  const fsm = corpus.find((item) => item.id === 'fsm-3state')!;
  if (typeof fsm.src !== 'string') throw new Error('Expected single-file FSM fixture');
  await openSourceProject(page, [{ name: 'top.v', content: fsm.src }]);
  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  const rtl = page.getByRole('tab', { name: /^RTL · Готово/ });
  await expect(rtl).toBeVisible({ timeout: 90000 });
  await rtl.click();
  const gate = page.locator('.schematic-node[data-cell^="$auto$"][aria-label$=", $ne"]');
  await expect(gate.locator(':scope > title')).toContainText('Код управляемого регистра · top.v:4');
  await gate.press('Enter');
  await expect(page.getByText('Код управляемого регистра', { exact: true })).toBeVisible();
  await page.locator('.inspector-sources button').filter({ hasText: 'top.v:4–11' }).click();
  await expect(editorFile(page)).toHaveText('top.v');
  await expect(page.getByText(/^Строка 4 · столбец 1/)).toBeVisible();
  await expect(page.locator('.editor-pane .line-numbers.active-line-number')).toHaveText('4');
});

test('diagnostics open and mark the nested file when basenames match', async ({ page }) => {
  const result: BuildResult = {
    id: '41479756-878e-421f-8e1a-94f4cac2d00c',
    status: 'error',
    stage: 'synthesis',
    startedAt: new Date().toISOString(),
    top: 'top',
    projectHash: 'source-files',
    logs: '',
    diagnostics: [
      {
        severity: 'error',
        file: '/work/rtl/top.v',
        line: 2,
        message: 'Unexpected token in child module',
      },
    ],
  };
  const health: ToolchainStatus = {
    yosys: { available: true, engine: 'Yosys' },
    board: { name: 'Tang Nano 20K', device: 'GW2AR-18', family: 'Gowin' },
    capabilities: {
      synthesis: true,
      simulation: false,
      placeAndRoute: false,
      bitstream: false,
      programming: false,
    },
  };
  await page.route('**/api/health', (route) => route.fulfill({ json: health }));
  await page.route('**/api/builds', (route) => route.fulfill({ json: result }));
  await openSourceProject(page, [
    { name: 'top.v', content: 'module top(input a, output y);\n child u(a,y);\nendmodule' },
    {
      name: 'rtl/top.v',
      content: 'module child(input a, output y);\n assign y = a & ;\nendmodule',
    },
  ]);
  await page.getByRole('button', { name: 'Синтезировать', exact: true }).click();
  const diagnostic = page.getByRole('button', { name: /Unexpected token in child module/ });
  await expect(diagnostic).toBeVisible();
  await expect(page.locator('.monaco-editor .squiggly-error:visible')).toHaveCount(0);
  await diagnostic.click();
  await expect(editorFile(page)).toHaveText('rtl/top.v');
  await expect(page.locator('.monaco-editor .squiggly-error:visible').first()).toBeVisible();
  const cursor = page.locator('.editor-pane .line-numbers.active-line-number');
  await expect(cursor).toHaveText('2');
  await page.keyboard.press('Control+Home');
  await expect(cursor).toHaveText('1');
  await diagnostic.click();
  await expect(cursor).toHaveText('2');
});
