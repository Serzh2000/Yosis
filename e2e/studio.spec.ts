import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { SAYLINX_RBF_BYTES } from '../shared/saylinx-programming';
import type { Project } from '../shared/types';
import { programmingFixture } from '../tests/fixtures/gowin-bitstream';

async function openProjects(page: Page) {
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
}

/** The tabs of the real board sit in a collapsed group of the menu: open it if it is closed. */
async function openRealBoardTabs(page: Page) {
  const chip = page.getByRole('tab', { name: /^Кристалл/ });
  if (!(await chip.isVisible())) await page.locator('.sh-tab-group-toggle').click();
}

test('Tang clears the previous file while reading the newest bitstream', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      if (this.name === 'A.fs') return read.call(this);
      return new Promise((resolve) => {
        window.addEventListener('read-' + this.name, () => resolve(read.call(this)), {
          once: true,
        });
      });
    };
  });
  await page.goto('/?tab=code');
  await openRealBoardTabs(page);
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  const file = page.locator('input[accept=".fs"]');
  const artifact = page.locator('.programming-artifact');
  const select = (name: string) =>
    file.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(programmingFixture()) });
  await select('A.fs');
  await expect(artifact.locator('strong')).toHaveText('A.fs');
  await select('B.fs');
  await expect(artifact).toContainText('Проверяем битстрим');
  await expect(artifact.locator('strong')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Загрузить в SRAM' })).toBeDisabled();
  await select('C.fs');
  await page.evaluate(() => window.dispatchEvent(new Event('read-C.fs')));
  await expect(artifact.locator('strong')).toHaveText('C.fs');
  await page.evaluate(() => window.dispatchEvent(new Event('read-B.fs')));
  await expect(artifact.locator('strong')).toHaveText('C.fs');
});

for (const editOffline of [false, true]) {
  test(
    editOffline
      ? 'studio saves offline edits separately after IndexedDB recovers'
      : 'studio restores the saved selection after IndexedDB is temporarily unavailable',
    async ({ page }) => {
      await page.addInitScript(() => {
        if (sessionStorage.getItem('saved-work-seeded')) return;
        sessionStorage.setItem('saved-work-seeded', 'true');
        localStorage.setItem(
          'yosis.current.v1',
          JSON.stringify({
            name: 'saved-work',
            top: 'top',
            board: 'tangnano20k',
            files: [
              { name: 'top.v', content: 'module top(output led); assign led = 1; endmodule' },
            ],
          }),
        );
      });
      await page.goto('/?tab=code');
      await expect.poll(() => new URL(page.url()).searchParams.get('project')).toBeTruthy();
      const savedId = new URL(page.url()).searchParams.get('project');
      await page.addInitScript(() => {
        const open = indexedDB.open.bind(indexedDB);
        let blocked = true;
        window.addEventListener('restore-project-db', () => (blocked = false), { once: true });
        indexedDB.open = (name, version) => {
          if (blocked && name === 'yosis.projects.v2')
            throw new DOMException('Temporary DB failure');
          return open(name, version);
        };
      });
      await page.goto('/?tab=code');
      await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
      await expect.poll(() => new URL(page.url()).searchParams.get('project')).not.toBe(savedId);
      await expect(page.getByRole('tab', { name: /^Код/ })).toBeAttached();
      const draftId = new URL(page.url()).searchParams.get('project');
      if (editOffline) {
        await page.locator('.monaco-editor .view-lines').first().click();
        await page.keyboard.press('Control+End');
        await page.keyboard.insertText('\n// offline-edit');
      }
      await page.evaluate(() => window.dispatchEvent(new Event('restore-project-db')));
      await expect
        .poll(() => new URL(page.url()).searchParams.get('project'))
        .toBe(editOffline ? draftId : savedId);
      await expect
        .poll(() =>
          page.evaluate(
            (id) =>
              new Promise((resolve, reject) => {
                const request = indexedDB.open('yosis.projects.v2');
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                  const db = request.result;
                  const tx = db.transaction(['meta', 'projects'], 'readonly');
                  const selected = tx.objectStore('meta').get('current');
                  const count = tx.objectStore('projects').count();
                  const draft = id ? tx.objectStore('projects').get(id) : undefined;
                  tx.oncomplete = () => {
                    db.close();
                    const hasEdit = draft?.result?.project.files.some(
                      ({ content }: { content: string }) => content.includes('// offline-edit'),
                    );
                    resolve([selected.result, count.result, !!hasEdit]);
                  };
                  tx.onabort = () => reject(tx.error);
                };
              }),
            draftId,
          ),
        )
        .toEqual([savedId, editOffline ? 2 : 1, editOffline]);
    },
  );
}

test('create a Saylinx project and download its Quartus sources', async ({ page }) => {
  await page.goto('/');
  await openProjects(page);
  const hub = page.getByRole('dialog', { name: 'Проекты' });
  await hub.getByRole('button', { name: /^Saylinx Cyclone IV/ }).click();
  await expect(hub.getByLabel('Модель платы')).toHaveValue('saylinx');
  await hub.getByLabel('Верхний модуль Verilog').fill('saylinx_demo');
  await hub.getByRole('button', { name: 'Далее' }).click();
  await expect(hub.getByRole('row', { name: /buzzer_n C11/ })).toBeVisible();
  await hub.getByRole('button', { name: 'Создать проект' }).click();
  await expect(hub).not.toBeVisible();

  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  await expect(page.getByRole('tab', { name: /^RTL · Готово/ })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('tab', { name: /^Выводы/ }).click();
  await expect(page.getByRole('row', { name: /led\[0\].*LED0 · E10/ })).toBeVisible();
  await page.getByText('Файл ограничений', { exact: true }).click();
  await page.getByLabel('Файл', { exact: true }).selectOption('board.sdc');
  await expect(page.getByText('TimeQuest SDC', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать проект Quartus' }).click();
  const archive = unzipSync(await readFile(await (await download).path()));
  expect(strFromU8(archive['yosis.qsf'])).toContain('TOP_LEVEL_ENTITY saylinx_demo');
  expect(strFromU8(archive['top.v'])).toContain('module saylinx_demo');
  await expect(page.getByRole('tab', { name: 'Gowin', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Сборка и загрузка Saylinx' })).toBeVisible();
});

test('Saylinx build availability recovers after a health error', async ({ page }) => {
  let healthy = false;
  await page.route('**/api/saylinx/health', (route) =>
    healthy
      ? route.fulfill({ json: { available: true } })
      : route.fulfill({ status: 502, body: 'Restarting' }),
  );
  await page.goto('/');
  await openProjects(page);
  const hub = page.getByRole('dialog', { name: 'Проекты' });
  await hub.getByRole('button', { name: /^Saylinx Cyclone IV/ }).click();
  await hub.getByLabel('Верхний модуль Verilog').fill('saylinx_demo');
  await hub.getByRole('button', { name: 'Далее' }).click();
  await hub.getByRole('button', { name: 'Создать проект' }).click();
  await expect(hub).not.toBeVisible();
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  const build = page.getByRole('button', { name: 'Собрать битстрим' });
  const retry = page.getByRole('button', { name: 'Проверить доступность сборки' });
  await expect(retry).toBeVisible();
  await expect(build).toBeDisabled();
  healthy = true;
  await retry.click();
  await expect(build).toBeEnabled();
  let submissions = 0;
  let resumed = 0;
  const job = { id: 'saved-job', status: 'queued', stage: 'Quartus', logs: '' };
  await page.route('**/api/saylinx/builds', (route) => {
    submissions++;
    return route.fulfill({ json: job });
  });
  await page.route('**/api/saylinx/builds/saved-job', (route) => {
    resumed++;
    return route.fulfill({ json: job });
  });
  await page.route('**/api/saylinx/builds/saved-job/status?*', (route) =>
    route.fulfill({
      json: { ...job, status: 'running', logs: '', nextLogOffset: 0, logReset: false },
    }),
  );
  await build.click();
  await expect
    .poll(() => page.evaluate(() => Object.values(localStorage).includes('saved-job')))
    .toBe(true);
  await page.reload();
  const connection = page.getByRole('tab', { name: 'Подключение', exact: true });
  await connection.click();
  await expect.poll(() => resumed).toBeGreaterThan(0);
  expect(submissions).toBe(1);
});

test('disconnecting the selected USB-Blaster clears Saylinx programming readiness', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const configuration = {
      configurationValue: 1,
      interfaces: [
        {
          interfaceNumber: 0,
          alternates: [
            {
              alternateSetting: 0,
              endpoints: [
                { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 64 },
                { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 64 },
              ],
            },
          ],
        },
      ],
    };
    const replies = [[0], [0xdd, 0x10, 0x0f, 0x02, 0xff, 0xff, 0xff], Array(7).fill(1), [1]];
    let read = 0;
    const device = {
      vendorId: 0x09fb,
      productId: 0x6001,
      opened: false,
      configuration,
      configurations: [configuration],
      open: async () => {
        device.opened = true;
        read = 0;
      },
      close: async () => {
        device.opened = false;
      },
      claimInterface: async () => {},
      releaseInterface: async () => {},
      controlTransferOut: async () => ({ status: 'ok' }),
      transferOut: async (_endpoint: number, data: Uint8Array) => ({
        status: 'ok',
        bytesWritten: data.length,
      }),
      transferIn: async () => ({
        status: 'ok',
        data: new DataView(Uint8Array.from([0x31, 0x60, ...replies[read++]]).buffer),
      }),
    };
    const usb = Object.assign(new EventTarget(), { requestDevice: async () => device });
    Object.defineProperty(navigator, 'usb', { value: usb });
    window.addEventListener('disconnect-other', () =>
      usb.dispatchEvent(Object.assign(new Event('disconnect'), { device: {} })),
    );
    window.addEventListener('disconnect-selected', () =>
      usb.dispatchEvent(Object.assign(new Event('disconnect'), { device })),
    );
  });
  const image = Buffer.alloc(SAYLINX_RBF_BYTES);
  const sha256 = createHash('sha256').update(image).digest('hex');
  await page.route('**/api/saylinx/health', (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.route('**/api/saylinx/builds', (route) =>
    route.fulfill({ json: { id: 'built', status: 'success', stage: 'Готово', sha256 } }),
  );
  await page.route('**/api/saylinx/builds/built/artifacts/design.rbf', (route) =>
    route.fulfill({ body: image }),
  );
  await page.goto('/');
  await openProjects(page);
  const hub = page.getByRole('dialog', { name: 'Проекты' });
  await hub.getByRole('button', { name: /^Saylinx Cyclone IV/ }).click();
  await hub.getByRole('button', { name: 'Далее' }).click();
  await hub.getByRole('button', { name: 'Создать проект' }).click();
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  await page.getByRole('button', { name: 'Собрать битстрим' }).click();
  await page.getByRole('button', { name: 'Выбрать USB-Blaster' }).click();
  const identity = page.getByText('USB-Blaster · JTAG ID 0x020F10DD');
  const program = page.getByRole('button', { name: 'Загрузить в SRAM' });
  await expect(identity).toBeVisible();
  await expect(program).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('disconnect-other')));
  await expect(program).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('disconnect-selected')));
  await expect(identity).toHaveCount(0);
  await expect(program).toBeDisabled();
});

test('Saylinx hashes after a pause and resumes the restored source when a busy build ends', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const browser: Window = window;
    const nativeTimeout = browser.setTimeout.bind(browser);
    const nativeClear = browser.clearTimeout.bind(browser);
    const delayed = new Map<number, () => void>();
    browser.setTimeout = (handler, delay, ...args) => {
      if (
        document.documentElement?.dataset.holdHashes !== 'true' ||
        delay !== 300 ||
        typeof handler !== 'function'
      )
        return nativeTimeout(handler, delay, ...args);
      const id = nativeTimeout(() => {}, 60_000);
      delayed.set(id, () => handler(...args));
      return id;
    };
    browser.clearTimeout = (id) => {
      if (id !== undefined) delayed.delete(id);
      nativeClear(id);
    };
    window.addEventListener('release-hashes', () => {
      delete document.documentElement.dataset.holdHashes;
      for (const [id, run] of delayed) {
        nativeClear(id);
        run();
      }
      delayed.clear();
    });
    const digest = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = function (algorithm, data) {
      const text = new TextDecoder().decode(data);
      if (text.startsWith('["') && text.includes('","saylinx_demo",[')) {
        const root = document.documentElement;
        root.dataset.saylinxHashes = String(Number(root.dataset.saylinxHashes ?? 0) + 1);
        root.dataset.saylinxSource = text;
      }
      return digest.call(this, algorithm, data);
    };
  });
  const image = Buffer.alloc(SAYLINX_RBF_BYTES);
  const sha256 = createHash('sha256').update(image).digest('hex');
  const saved = { id: 'version-b', status: 'success', stage: 'Версия B', logs: '', sha256 };
  const started = { id: 'version-a', status: 'queued', stage: 'Версия A', logs: '' };
  const failed = { ...started, status: 'error', error: 'Сборка A завершена' };
  let originalSource = '';
  let submitted = 0;
  let resumed = 0;
  let downloaded = 0;
  let finish = false;
  await page.route('**/api/saylinx/health', (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.route('**/api/saylinx/builds', (route) => {
    const { project } = route.request().postDataJSON() as { project: Project };
    const top = project.files.find(({ name }) => name === 'top.v')!.content;
    submitted++;
    if (submitted === 1) {
      originalSource = JSON.stringify([project.id, project.top, project.files]);
      return route.fulfill({ json: saved });
    }
    expect(top).toContain('// temporary edit');
    return route.fulfill({ json: started });
  });
  await page.route('**/api/saylinx/builds/version-a/status?*', (route) =>
    route.fulfill({ json: { ...(finish ? failed : started), nextLogOffset: 0, logReset: false } }),
  );
  await page.route('**/api/saylinx/builds/version-a', (route) => route.fulfill({ json: failed }));
  await page.route('**/api/saylinx/builds/version-b', (route) => {
    resumed++;
    return route.fulfill({ json: saved });
  });
  await page.route('**/api/saylinx/builds/version-b/artifacts/design.rbf', (route) => {
    downloaded++;
    return route.fulfill({ body: image });
  });

  await page.goto('/');
  await openProjects(page);
  const hub = page.getByRole('dialog', { name: 'Проекты' });
  await hub.getByRole('button', { name: /^Saylinx Cyclone IV/ }).click();
  await hub.getByLabel('Верхний модуль Verilog').fill('saylinx_demo');
  await hub.getByRole('button', { name: 'Далее' }).click();
  await hub.getByRole('button', { name: 'Создать проект' }).click();
  await expect(hub).not.toBeVisible();
  const connect = page.getByRole('tab', { name: 'Подключение', exact: true });
  const code = page.getByRole('tab', { name: /^Код/ });
  const build = page.getByRole('button', { name: 'Собрать битстрим' });
  await connect.click();
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-saylinx-hashes', '1');
  await build.click();
  await expect.poll(() => downloaded).toBe(1);
  await expect(build).toBeEnabled();
  await code.click();
  const editor = page.locator('.monaco-editor .view-lines').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await html.evaluate((root) => (root.dataset.holdHashes = 'true'));
  await page.keyboard.insertText('\n// temporary edit');
  await page.keyboard.insertText(' 1');
  await page.keyboard.insertText(' 2');
  expect(await html.getAttribute('data-saylinx-hashes')).toBe('1');
  await page.evaluate(() => window.dispatchEvent(new Event('release-hashes')));
  await expect(html).toHaveAttribute('data-saylinx-hashes', '2');
  await connect.click();
  await build.click();
  await expect(page.getByText('Версия A', { exact: true })).toBeVisible();
  await code.click();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Backspace');
  await expect(html).toHaveAttribute('data-saylinx-hashes', '3');
  expect(await html.getAttribute('data-saylinx-source')).toBe(originalSource);
  const storageKey =
    'yosis.saylinx-build.v1.' + createHash('sha256').update(originalSource).digest('hex');
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(saved.id);
  expect(resumed).toBe(0);
  await connect.click();
  finish = true;
  await expect.poll(() => resumed).toBe(1);
  await expect.poll(() => downloaded).toBe(2);
  await expect(page.getByText('Версия B', { exact: true })).toBeVisible();
  await expect(page.getByText('Исходники изменились. Соберите битстрим заново.')).toHaveCount(0);
  expect(submitted).toBe(2);
});

test('pin planner swaps occupied pins by keyboard only in the active constraint file', async ({
  page,
}) => {
  const project: Project = {
    name: 'pin-planner-fixture',
    top: 'top',
    board: 'tangnano20k',
    files: [
      {
        name: 'top.v',
        content: 'module top(inout expansion, output [1:0] led, output pair); endmodule',
      },
      {
        name: 'board.cst',
        content: [
          '// Keep the board wiring notes.',
          'IO_LOC "led[0]" 15;',
          'IO_PORT "led[0]" IO_TYPE=LVCMOS33 DRIVE=8;',
          'IO_LOC "led[1]" 16;',
          'IO_PORT "led[1]" IO_TYPE=LVCMOS33 SLEW_RATE=SLOW;',
          'IO_LOC "pair" 33,34;',
          'IO_PORT "pair" IO_TYPE=LVDS25;',
        ].join('\n'),
      },
      {
        name: 'lights.cst',
        content: 'IO_LOC "led[1]" 16;\nIO_PORT "led[1]" IO_TYPE=LVCMOS33 SLEW_RATE=FAST;',
      },
    ],
  };
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('pin-test-seeded')) return;
    sessionStorage.setItem('pin-test-seeded', 'true');
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=constraints');
  const panel = page.getByRole('tabpanel', { name: /^Выводы/ });
  const signal = panel.getByRole('button', { name: 'led[0]', exact: true });
  const pin = panel.getByRole('button', { name: 'Вывод для led[0]', exact: true });
  const peerPin = panel.getByRole('button', { name: 'Вывод для led[1]', exact: true });
  const editor = panel.getByRole('region', { name: 'Назначение выбранного порта' });
  const assign = editor.getByRole('button', { name: 'Назначить', exact: true });
  await expect(pin).toContainText('15');
  await signal.press('Enter');
  await expect(signal).toHaveAttribute('aria-pressed', 'true');
  await pin.press('Enter');

  const picker = page.getByRole('dialog', { name: 'Выберите вывод для led[0]' });
  const search = picker.getByRole('textbox', { name: 'Поиск вывода' });
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(picker).toBeHidden();
  await expect(pin).toBeFocused();
  await pin.press('Enter');
  await search.fill('LED1');
  await picker.getByRole('button', { name: /^16\b/ }).press('Enter');
  await expect(picker).toBeHidden();
  await expect(pin).toContainText('15');
  await expect(peerPin).toContainText('16');
  await expect(editor).toContainText('led[1]');
  await editor.getByRole('button', { name: 'Переназначить', exact: true }).press('Enter');
  await expect(pin).toContainText('16');
  await expect(peerPin).toContainText('15');

  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();
  await page.reload();
  await expect(pin).toContainText('16');
  await expect(peerPin).toContainText('15');
  await expect(panel.getByRole('row', { name: /^pair\b/ })).toContainText(/33,\s*34/);
  await panel.getByRole('button', { name: 'pair', exact: true }).press('Enter');
  await expect(editor).toContainText('Это назначение редактируется в тексте .cst.');
  await panel.getByRole('button', { name: 'expansion', exact: true }).press('Enter');
  const map = panel.getByRole('group', {
    name: 'Назначение портов на корпус QN88, вид сверху',
    exact: true,
  });
  await expect(map.locator('[role="button"][tabindex="0"]')).toHaveCount(1);
  const reservedPad = map.getByRole('button', { name: /^Вывод 1 ·/ });
  await reservedPad.press('Enter');
  const details = page.getByRole('dialog', { name: 'Что написано у вывода 1' });
  await expect(details).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(reservedPad).toBeFocused();
  const nextPad = map.getByRole('button', { name: /^Вывод 11 ·/ });
  await map.getByRole('button', { name: /^Вывод 10 ·/ }).press('ArrowDown');
  await expect(nextPad).toBeFocused();
  await nextPad.press('Enter');
  await expect(nextPad).toHaveAttribute('aria-pressed', 'true');
  await expect(assign).toBeEnabled();
  await panel.getByRole('button', { name: 'Текст .cst', exact: true }).click();
  const constraints = panel.locator('.pin-text-editor .view-lines');
  await expect(constraints).toContainText('Keep the board wiring notes.');
  await expect(constraints).toContainText(/IO_LOC\s+"led\[0\]"\s+16;/);
  await expect(constraints).toContainText(/IO_PORT\s+"led\[0\]".*DRIVE=8/);
  await expect(constraints).toContainText(/IO_LOC\s+"led\[1\]"\s+15;/);
  await expect(constraints).toContainText(/IO_PORT\s+"led\[1\]".*SLEW_RATE=SLOW/);
  await panel.getByLabel('Файл назначений').selectOption('lights.cst');
  await expect(constraints).toContainText(/IO_LOC\s+"led\[1\]"\s+16;/);
  await expect(constraints).toContainText(/IO_PORT\s+"led\[1\]".*SLEW_RATE=FAST/);
  await expect(constraints).not.toContainText('led[0]');
  await panel.getByRole('button', { name: 'Планировщик выводов', exact: true }).click();
  await panel.getByLabel('Файл назначений').selectOption('lights.cst');
  await expect(pin).toHaveText('Выбрать');
  await expect(peerPin).toContainText('16');
});

test('create project, inspect RTL, simulate, place and reload the same workspace', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await openProjects(page);
  const wizard = page.getByRole('dialog', { name: 'Проекты' });
  await expect(wizard).toBeVisible();
  await wizard.getByRole('button', { name: 'На основе примера', exact: false }).click();
  await expect(wizard.getByRole('button', { name: 'Выбрать этот пример' })).toBeInViewport();
  await wizard.getByRole('button', { name: 'Выбрать этот пример' }).click();
  const projectName = `e2e-${Date.now()}`;
  await wizard.getByLabel('Название проекта').fill(projectName);
  await wizard.getByRole('button', { name: 'Далее' }).click();
  await wizard.getByRole('button', { name: 'Создать проект' }).click();
  await expect(wizard).not.toBeVisible();
  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  await expect(page.getByRole('tab', { name: /^RTL · Готово/ })).toBeVisible({ timeout: 90_000 });
  // Editing a built example must invalidate it, and the next build must clear that state.
  const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.press('Control+End');
  await page.keyboard.type('\n// Проверка новой версии исходников\n');
  await expect(page.getByRole('tab', { name: /^RTL · Нужна новая сборка/ })).toBeVisible();
  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  await expect(page.getByRole('tab', { name: /^RTL · Готово/ })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('tab', { name: /^RTL/ }).click();
  await expect(page.getByRole('tabpanel')).toBeVisible();
  await expect(page.getByRole('group', { name: /^Схема модуля/ })).toBeVisible();
  await expect(
    page.getByText('Исходники изменены. Схема относится к предыдущей сборке.', { exact: true }),
  ).not.toBeVisible();
  await page.getByRole('tab', { name: /^Диаграммы/ }).click();
  await page.getByRole('button', { name: 'Симулировать', exact: true }).click();
  await expect(page.locator('.waveform-track-svg').first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Показать led в RTL', exact: true }).last().click();
  await expect(page.getByRole('tab', { name: /^RTL/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.schematic-node.source-highlighted').first()).toBeVisible();
  expect(await page.locator('.schematic-edge.is-highlighted').count()).toBeGreaterThan(0);
  await page.getByRole('tab', { name: /^Выводы/ }).click();
  await page.getByRole('button', { name: 'led', exact: true }).click();
  // Selecting a pad previews the contact until the assignment is confirmed.
  await page
    .getByRole('button', { name: /^Вывод 16 ·/ })
    .locator('rect.pin-pad')
    .click();
  await page
    .getByRole('region', { name: 'Назначение выбранного порта' })
    .getByRole('button', { name: 'Назначить', exact: true })
    .click();
  await expect(
    page.getByText('led → 16. Назначение записано в board.cst.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'led', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Текст .cst', exact: true }).click();
  await page.getByRole('textbox', { name: 'Editor content', exact: true }).press('Control+End');
  await expect(page.locator('.pin-text-editor .view-lines')).toContainText(/IO_LOC\s+"led"\s+16;/);
  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  await expect(page.getByRole('tab', { name: /^RTL · Готово/ })).toBeVisible({ timeout: 90_000 });
  await openRealBoardTabs(page);
  await page.getByRole('tab', { name: /^Кристалл/ }).click();
  const place = page.getByRole('button', { name: 'Разместить и собрать', exact: true });
  await expect(place).toBeEnabled({ timeout: 90_000 });
  await place.click();
  await expect(
    page.getByRole('img', { name: 'Тепловая карта размещённых элементов FPGA' }),
  ).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole('tab', { name: /^Кристалл · Готово/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Кристалл/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.project-switcher')).toHaveText(projectName);
  const originalId = new URL(page.url()).searchParams.get('project');
  // Server sync is one of the project actions in the «Проекты» window.
  await openProjects(page);
  await page
    .getByRole('dialog', { name: 'Проекты' })
    .getByRole('button', { name: 'Синхронизация', exact: true })
    .click();
  const serverDialog = page.getByRole('region', { name: 'Проекты и прогресс на сервере' });
  await serverDialog
    .getByRole('button', { name: `Сохранить «${projectName}» на сервере`, exact: true })
    .click();
  await expect(
    serverDialog.getByText('Проект сохранён на сервере.', { exact: true }),
  ).toBeVisible();
  await serverDialog
    .getByRole('button', { name: `Открыть локальную копию «${projectName}»`, exact: true })
    .click();
  await expect(serverDialog).not.toBeVisible();
  await expect(page.getByRole('tab', { name: /^Код/ })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => new URL(page.url()).searchParams.get('project')).not.toBe(originalId);
  expect(errors).toEqual([]);
});

test('editor checks changed Verilog before a full synthesis', async ({ page }) => {
  await page.goto('/?tab=code');
  const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.press('Control+Home');
  await page.keyboard.type('.');
  await expect(page.getByText('Проверьте ошибки в коде', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await editor.press('Control+Z');
  await expect(page.getByText('Синтаксис проверен', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});

for (const width of [1024, 1366]) {
  test(`navigation and dialogs stay usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('/?tab=code');
    // The file panel is hidden on most tabs, but the tab bar must not shift when switching.
    const firstTab = page.getByRole('tab', { name: /^Код/ });
    const before = await firstTab.boundingBox();
    // The tabs of the real board sit in a collapsed group.
    await page.locator('.sh-tab-group-toggle').click();
    await page.getByRole('tab', { name: /^Подключение/ }).click();
    expect((await firstTab.boundingBox())?.x).toBe(before?.x);
    await page.getByRole('tab', { name: /^Код/ }).click();
    expect((await firstTab.boundingBox())?.x).toBe(before?.x);
    await expect(page.getByRole('button', { name: 'Файлы проекта', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: /^Код/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('tab', { name: /^Выводы/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await openProjects(page);
    const dialog = page.getByRole('dialog', { name: 'Проекты' });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds?.width).toBe(width);
    expect(bounds?.height).toBe(768);
    await dialog.getByRole('button', { name: /^На основе примера/ }).click();
    const grid = await dialog.getByLabel('Примеры в учебном порядке').boundingBox();
    expect(grid?.height).toBeGreaterThan(768 / 2);
    await expect(dialog.getByRole('button', { name: 'Выбрать этот пример' })).toBeInViewport();
    await dialog.getByRole('button', { name: /^Все уровни/ }).click();
    await expect(dialog.locator('.example-card')).toHaveCount(276);
    await dialog.getByRole('button', { name: 'К выбору начала', exact: true }).click();
    await expect(dialog.getByRole('button', { name: /^Из логических элементов/ })).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Создать проект', exact: true })).toBeFocused();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });
}

test('the examples workshop shows the same examples in Verilog and in SystemVerilog', async ({
  page,
}) => {
  await page.goto('/');
  await openProjects(page);
  const dialog = page.getByRole('dialog', { name: 'Проекты' });
  await dialog.getByRole('button', { name: /^На основе примера/ }).click();
  await dialog.getByRole('button', { name: /^Все уровни/ }).click();
  await expect(dialog.locator('.example-card')).toHaveCount(276);
  await expect(dialog.locator('.example-card code').first()).toHaveText('Verilog + CST');
  const language = dialog.getByRole('group', { name: 'Язык описания схем' });
  await language.getByRole('button', { name: 'SystemVerilog' }).click();
  await expect(dialog.locator('.example-card')).toHaveCount(276);
  await expect(dialog.locator('.example-card code').first()).toHaveText('SystemVerilog + CST');
  await language.getByRole('button', { name: 'Verilog', exact: true }).click();
  await expect(dialog.locator('.example-card code').first()).toHaveText('Verilog + CST');
});

test('graphical source is editable, reloadable and follows the real synthesis, simulation and bitstream pipeline', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await openProjects(page);
  const wizard = page.getByRole('dialog', { name: 'Проекты' });
  await wizard.getByRole('button', { name: /^Из логических элементов/ }).click();
  const name = `circuit-${Date.now()}`;
  await wizard.getByLabel('Название проекта').fill(name);
  await wizard.getByRole('button', { name: 'Далее', exact: true }).click();
  await wizard.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Конструктор/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Новый проект начинается с пустого поля; готовая схема открывается из «Примеров».
  const editor = page.getByRole('tabpanel');
  await expect(editor.getByText(/0 элементов · 0 проводов/).first()).toBeVisible();
  await editor.getByRole('button', { name: 'Примеры', exact: true }).first().click();
  await page.getByRole('button', { name: 'Открыть', exact: true }).first().click();
  await expect(editor.getByText(/2 элемента · 1 провод/).first()).toBeVisible();
  // Свойства и проблемы лежат на холсте карточкой и по умолчанию закрыты.
  await editor.getByRole('button', { name: 'Свойства и проблемы' }).click();
  await expect(editor.getByText('Схема готова к сборке', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'И (AND)', exact: true }).click();
  await expect(editor.getByText(/3 элемента · 1 провод/).first()).toBeVisible();
  await expect(editor.getByText('Схема готова к сборке', { exact: true })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Отменить (Ctrl+Z)' }).click();
  await expect(editor.getByText(/2 элемента · 1 провод/).first()).toBeVisible();
  await expect(editor.getByText('Схема готова к сборке', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Повторить (Ctrl+Y)' }).click();
  await expect(editor.getByText(/3 элемента · 1 провод/).first()).toBeVisible();
  await editor.getByRole('button', { name: 'Отменить (Ctrl+Z)' }).click();
  await editor.getByRole('button', { name: 'Verilog', exact: true }).click();
  await expect(page.getByLabel('Verilog из схемы')).toContainText('module top');
  await editor.getByRole('button', { name: 'Вернуться к схеме', exact: true }).click();
  const scale = editor.getByLabel('Текущий масштаб');
  const initialScale = Number((await scale.innerText()).replace('%', ''));
  await editor.getByRole('button', { name: 'Увеличить масштаб (+)' }).click();
  expect(Number((await scale.innerText()).replace('%', ''))).toBeGreaterThan(initialScale);
  await editor.getByRole('button', { name: 'Показать всю схему (F)' }).click();
  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/^Элемент led0:/)).toBeVisible();
  await page.getByRole('button', { name: /^Синтезировать/ }).click();
  await expect(page.getByRole('tab', { name: /^RTL · Готово/ })).toBeVisible({ timeout: 90000 });
  await page.getByRole('tab', { name: /^Диаграммы/ }).click();
  await page.getByRole('button', { name: 'Симулировать', exact: true }).click();
  await expect(page.locator('.waveform-track-svg').first()).toBeVisible({ timeout: 60000 });
  await page.getByRole('tab', { name: /^Выводы/ }).click();
  const pinZoom = page.getByRole('group', { name: /^Масштаб: Назначение портов/ });
  await pinZoom.getByRole('button', { name: 'Увеличить масштаб' }).click();
  await expect(pinZoom.getByLabel('Текущий масштаб')).toHaveText('125%');
  await openRealBoardTabs(page);
  await page.getByRole('tab', { name: /^Кристалл/ }).click();
  const place = page.getByRole('button', { name: 'Разместить и собрать', exact: true });
  await expect(place).toBeEnabled({ timeout: 90000 });
  await place.click();
  await expect(
    page.getByRole('img', { name: 'Тепловая карта размещённых элементов FPGA' }),
  ).toBeVisible({ timeout: 120000 });
  expect(errors).toEqual([]);
});

test('constructor tab of a Verilog project explains the conflict and opens the element wizard', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=design');
  const empty = page.getByTestId('no-schematic');
  await expect(empty.getByRole('heading', { name: 'В этом проекте нет схемы' })).toBeVisible();
  await expect(empty).toContainText('уже есть файл top.v');
  await expect(empty.getByRole('button', { name: 'Добавить схему в этот проект' })).toHaveCount(0);
  await empty.getByRole('button', { name: 'Новый проект из элементов' }).click();
  const wizard = page.getByRole('dialog', { name: 'Проекты' });
  await expect(wizard.getByLabel('Название проекта')).toBeVisible();
  await wizard.getByLabel('Название проекта').fill(`from-elements-${Date.now()}`);
  await wizard.getByRole('button', { name: 'Далее', exact: true }).click();
  await wizard.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Конструктор/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('no-schematic')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'И (AND)', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('laboratory runs the design, puts a part on a breadboard and edits it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=virtual');
  const lab = page.getByRole('region', { name: 'Лаборатория' }).last();
  // The starter project is combinational: it runs without a clock on pin 4.
  await expect(lab.getByRole('status').first()).toContainText('Время на плате', {
    timeout: 60_000,
  });
  // The bench is one WebGL scene, so parts are worked with through the list and the side panel.
  await expect(lab.getByRole('application', { name: /Монтажный стол/ })).toBeVisible();
  await lab.getByRole('button', { name: 'Добавить деталь: Макетная плата', exact: true }).click();
  await lab.getByRole('button', { name: 'Добавить деталь: Светодиод', exact: true }).click();
  const card = lab.getByRole('region', { name: 'Выбранное' });
  await expect(card.getByRole('heading', { name: 'Светодиод' })).toBeVisible();
  // A part has a plus and a minus, and nothing is wired to them yet.
  await expect(card.getByText('не подключён')).toHaveCount(3);
  // The properties window: changes show at once.
  await card.getByRole('button', { name: /Свойства/ }).click();
  const properties = page.getByRole('dialog', { name: 'Свойства детали' });
  await properties.getByRole('radio', { name: 'Синий' }).click();
  await expect(properties.getByRole('radio', { name: 'Синий' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await properties.getByRole('button', { name: 'Готово' }).click();
  await expect(properties).toHaveCount(0);
  // Remove the part, bring it back with undo, then clear the whole bench.
  await card.getByRole('button', { name: 'Убрать деталь' }).click();
  await expect(card.getByRole('heading', { name: 'Ничего не выбрано' })).toBeVisible();
  await lab.getByRole('button', { name: 'Отменить', exact: true }).click();
  await lab.getByRole('button', { name: 'Убрать всё со стола' }).click();
  await page
    .getByRole('dialog', { name: 'Убрать всё со стола?' })
    .getByRole('button', { name: 'Убрать всё' })
    .click();
  await expect(card.getByRole('heading', { name: 'Ничего не выбрано' })).toBeVisible();
  const instructions = lab.getByText(/встанет на макетную плату/);
  await expect(instructions).toBeHidden();
  await lab.getByText('Как пользоваться', { exact: true }).click();
  await expect(instructions).toBeVisible();
  expect(errors).toEqual([]);
});

test('the start screen opens the project window on request', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'С чего начнём?' }),
  ).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'Проекты' });
  await expect(dialog).toHaveCount(0);
  await openProjects(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'С чего начнём?' })).toBeVisible();
});

test('reloading a page with a project open returns to the work, not to the projects window', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть студию', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Проекты' })).not.toBeVisible();
  await expect(page).toHaveURL(/project=/);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Синтезировать/ })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Проекты' })).not.toBeVisible();
});

test('a slow backup verification never replaces the latest selected file', async ({ page }) => {
  await page.addInitScript(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name.startsWith('bl616-aaaaaaaaaaaa-'))
        await new Promise<void>((resolve) => {
          window.addEventListener('release-first-backup', () => resolve(), { once: true });
        });
      return original.call(this);
    };
    const digest = SubtleCrypto.prototype.digest;
    let digests = 0;
    SubtleCrypto.prototype.digest = async function (algorithm, data) {
      const result = await digest.call(this, algorithm, data);
      if (data.byteLength === 2 ** 19 && ++digests === 2)
        document.documentElement.dataset.backupDigested = 'true';
      return result;
    };
  });
  await page.goto('/?tab=code');
  await openRealBoardTabs(page);
  await page.getByRole('tab', { name: 'Подключение', exact: true }).click();
  await page.getByRole('button', { name: 'Отладчик', exact: true }).click();
  const input = page.locator('.programming-setup input[type=file]');
  const select = async (chipId: string, fill: number) => {
    const buffer = Buffer.alloc(2 ** 19, fill);
    const hash = createHash('sha256').update(buffer).digest('hex');
    await input.setInputFiles({
      name: 'bl616-' + chipId + '-' + hash + '.bin',
      mimeType: 'application/octet-stream',
      buffer,
    });
  };
  await select('aaaaaaaaaaaa', 0x12);
  await select('bbbbbbbbbbbb', 0x34);
  const review = page.locator('.debugger-install-review');
  await expect(review).toContainText('bbbbbbbbbbbb');
  await page.evaluate(() => window.dispatchEvent(new Event('release-first-backup')));
  await expect(page.locator('html')).toHaveAttribute('data-backup-digested', 'true');
  await expect(review).toContainText('bbbbbbbbbbbb');
});
