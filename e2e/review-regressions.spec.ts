import { expect, test, type Page } from '@playwright/test';

async function clickClipboardTool(page: Page, name: string) {
  const toolbar = page.getByRole('toolbar', { name: 'Инструменты конструктора' });
  const tool = toolbar.getByRole('button', { name, exact: true });
  if (!(await tool.isVisible())) {
    await toolbar.getByRole('button', { name: 'Ещё инструменты' }).click();
  }
  await tool.click();
}

async function accounts(page: Page, owner = () => null as string | null) {
  await page.route('**/api/auth/me', (route) => {
    const id = owner();
    return route.fulfill({
      json: { user: id ? { id, login: id, displayName: id, role: 'student' } : null },
    });
  });
  await page.route('**/api/learn-progress/sync', (route) =>
    route.fulfill({ json: route.request().postDataJSON() }),
  );
}

test('bulk credentials survive tab navigation and reload until confirmed', async ({ page }) => {
  const teacher = { id: 'teacher', login: 'teacher', displayName: 'Teacher', role: 'teacher' };
  const issued = {
    id: 'pupil',
    displayName: 'Ada Lovelace',
    login: 'ada',
    password: 'm1a2s3k4e5d6',
  };
  let originalId = '';
  let complete = () => {};
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let submitted = 0;
  let recovered = 0;
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: teacher } }));
  await page.route('**/api/teacher/overview', (route) =>
    route.fulfill({ json: { students: [], classes: [] } }),
  );
  await page.route('**/api/teacher/students/bulk', async (route) => {
    const request = route.request().postDataJSON() as { requestId: string; names?: string };
    if (request.names) {
      expect(request.names).toBe(issued.displayName);
      originalId = request.requestId;
      submitted++;
      await pending;
    } else {
      expect(request.requestId).toBe(originalId);
      recovered++;
    }
    await route.fulfill({ json: { created: [issued], skipped: [] } });
  });

  await page.goto('/learn/teacher');
  const people = page.getByRole('tab', { name: 'Ученики и классы' });
  await people.click();
  await page.getByLabel('Имена, по одному в строке').fill(issued.displayName);
  await page.getByRole('button', { name: 'Создать учеников' }).click();
  await expect.poll(() => submitted).toBe(1);
  await page.getByRole('tab', { name: 'Класс', exact: true }).click();
  complete();
  await page.getByRole('button', { name: 'Открыть выданные пароли' }).click();
  await expect(page.getByText(issued.password)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Открыть выданные пароли' }).click();
  await expect(page.getByText(issued.password)).toBeVisible();
  expect(recovered).toBe(1);
  await page.getByRole('button', { name: 'Завершить выдачу паролей' }).click();
  await page.reload();
  await people.click();
  await expect(page.getByRole('button', { name: 'Создать учеников' })).toBeVisible();
  await expect(page.getByText(issued.password)).toHaveCount(0);
  expect(submitted).toBe(1);
  expect(recovered).toBe(1);
});

test('inserting a sample edits its practice once and preserves a different page draft', async ({
  page,
}) => {
  await accounts(page);
  const secondDraft = 'yosis.learn.v2.draft.guest.and-practice';
  await page.addInitScript((key) => localStorage.setItem(key, '// keep this draft'), secondDraft);

  await page.goto('/learn/verilog/not-invert');
  const example = await page.locator('.learn-code pre code').textContent();
  await page.getByRole('button', { name: 'В редактор' }).click();
  await expect(page).toHaveURL(/\/learn\/verilog\/not-practice$/);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('yosis.learn.v2.draft.guest.not-practice')),
    )
    .toBe(example);

  await page.evaluate(() => {
    history.pushState(null, '', '/learn/verilog/and-practice');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  const editor = page.locator('.learn-sim-editor');
  await expect(editor.locator('.view-lines')).toContainText('// keep this draft');
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), secondDraft))
    .toBe('// keep this draft');
});

test('arrow keys in the circuit canvas move the selected node without turning the page', async ({
  page,
}) => {
  await accounts(page);
  await page.goto('/learn/schematic/circuit-not');
  const button = page.getByRole('button', { name: /^Элемент a:/ });
  await button.press('Enter');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const node = page.locator('.circuit-node.selected');
  const before = await node.getAttribute('transform');
  await button.press('ArrowLeft');
  await expect(node).not.toHaveAttribute('transform', before!);
  await expect(page).toHaveURL(/\/learn\/schematic\/circuit-not$/);
  await button.press('ArrowRight');
  await expect(node).toHaveAttribute('transform', before!);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('delayed schematic paste includes intervening edits and stops after switching files', async ({
  page,
}) => {
  await accounts(page);
  await page.addInitScript(() => {
    let text = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => {
          text = value;
        },
        readText: () =>
          new Promise<string>((resolve) => {
            const requested = text;
            document.documentElement.dataset.clipboardPending = 'true';
            window.addEventListener(
              'finish-clipboard',
              () => {
                delete document.documentElement.dataset.clipboardPending;
                resolve(requested);
              },
              { once: true },
            );
          }),
      },
    });
  });
  await page.goto('/learn/schematic/circuit-not');
  await page.getByRole('button', { name: /^Элемент a:/ }).press('Enter');
  await clickClipboardTool(page, 'Копировать (Ctrl+C)');
  const nodes = page.locator('.circuit-node');
  const count = await nodes.count();
  const paste = () => clickClipboardTool(page, 'Вставить (Ctrl+V)');
  const finish = () => page.evaluate(() => window.dispatchEvent(new Event('finish-clipboard')));
  await paste();
  await expect(page.locator('html')).toHaveAttribute('data-clipboard-pending', 'true');
  await page.locator('.circuit-node.selected').press('Control+d');
  await expect(nodes).toHaveCount(count + 1);
  await finish();
  await expect(nodes).toHaveCount(count + 2);
  await paste();
  await page.evaluate(() => {
    history.pushState(null, '', '/learn/schematic/circuit-and');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('button', { name: /^Элемент b:/ })).toBeVisible();
  const nextCount = await nodes.count();
  await finish();
  await expect(nodes).toHaveCount(nextCount);
  await page.evaluate(() => {
    history.pushState(null, '', '/learn/schematic/circuit-not');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(nodes).toHaveCount(count + 2);
});

test('the migrated bench credits the original learner and a clean bench opens for the next account', async ({
  page,
}) => {
  let user = 'alice';
  await accounts(page, () => user);
  await page.route('**/api/lab', (route) => route.fulfill({ status: 503 }));
  await page.addInitScript(() => {
    localStorage.setItem('yosis.learn.v2.owner', JSON.stringify('alice'));
    localStorage.setItem(
      'yosis.lab.v1.00000000-0000-4000-8000-00000000b001',
      JSON.stringify({
        parts: [{ uid: 'led', def: 'led', x: 20, y: 20, turn: 0, opts: {} }],
        wires: [
          { id: 'power', from: 'led:VCC', to: 'board:3V3' },
          { id: 'ground', from: 'led:GND', to: 'board:GND' },
          { id: 'signal', from: 'led:A', to: 'board:15' },
        ],
      }),
    );
  });
  await page.goto('/learn/schematic/led-first');
  await expect(page.locator('.lc-body')).toHaveAttribute('data-done', 'true', { timeout: 20_000 });
  user = 'bob';
  await page.reload();
  await expect(page.getByRole('button', { name: 'Кабинет: bob' })).toBeVisible();
  await expect(page.getByRole('application', { name: /Монтажный стол/ })).toBeVisible();
  await expect(page.getByText('Светодиод стоит на столе', { exact: true })).toBeVisible();
  await expect(page.locator('.lc-body')).not.toHaveAttribute('data-done', 'true');
  expect(
    await page.evaluate(() =>
      localStorage.getItem('yosis.learn.v3.user:bob.book.schematic.progress'),
    ),
  ).toBeNull();
});

test('delayed schematic cut keeps a wire added after copying the selected node', async ({
  page,
}) => {
  await accounts(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            document.documentElement.dataset.cutPending = 'true';
            window.addEventListener(
              'finish-cut',
              () => {
                delete document.documentElement.dataset.cutPending;
                resolve();
              },
              { once: true },
            );
          }),
      },
    });
  });
  await page.goto('/learn/schematic/circuit-not');
  const selected = page.getByRole('button', { name: /^Элемент a:/ });
  const wire = page.getByRole('button', { name: /^Провод a\./ });
  await expect(wire).toHaveCount(0);
  await selected.press('Enter');
  const html = page.locator('html');
  await clickClipboardTool(page, 'Вырезать (Ctrl+X)');
  await expect(html).toHaveAttribute('data-cut-pending', 'true');
  await page.locator('.circuit-terminal[aria-label^="a.Y:"]').press('Enter');
  await page.locator('.circuit-terminal[aria-label^="y.A:"]').press('Enter');
  await expect(wire).toHaveCount(1);
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('finish-cut'));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await expect(html).not.toHaveAttribute('data-cut-pending');
  await expect(selected).toBeVisible();
  await expect(wire).toHaveCount(1);
});

test('an unidentified old draft is only opened after account login and confirmation', async ({
  page,
}) => {
  let user: string | null = null;
  await accounts(page, () => user);
  const legacy = 'yosis.learn.v1.draft.not-practice';
  await page.addInitScript((key) => localStorage.setItem(key, '// old computer draft'), legacy);
  await page.route('**/api/auth/login', (route) => {
    user = 'alice';
    return route.fulfill({
      json: { user: { id: user, login: user, displayName: user, role: 'student' } },
    });
  });
  await page.goto('/learn/verilog/not-practice');
  const editor = page.locator('.learn-sim-editor .view-lines');
  const restore = page.getByRole('button', {
    name: 'Восстановить старый черновик этого компьютера',
  });
  await expect(editor).not.toContainText('old computer draft');
  await expect(restore).toHaveCount(0);
  await page.getByRole('button', { name: 'Войти в аккаунт' }).click();
  await page.getByLabel('Логин').fill('alice');
  await page.getByLabel('Пароль').fill('password');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(restore).toBeVisible();
  page.once('dialog', (dialog) => dialog.dismiss());
  await restore.click();
  await expect(editor).not.toContainText('old computer draft');
  page.once('dialog', (dialog) => dialog.accept());
  await restore.click();
  await expect(editor).toContainText('old computer draft');
  await page.getByRole('textbox', { name: 'Editor content', exact: true }).press('End');
  await page.keyboard.insertText(' (edited)');
  await expect(editor).toContainText('old computer draft (edited)');
  page.once('dialog', (dialog) => dialog.accept());
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать старый черновик этого компьютера' }).click();
  expect((await downloaded).suggestedFilename()).toBe('not-practice-old.v');
  await expect(editor).toContainText('old computer draft (edited)');
  expect(await page.evaluate((key) => localStorage.getItem(key), legacy)).toBe(
    '// old computer draft',
  );
});

test('undo before the autosave debounce restores the saved editor status', async ({ page }) => {
  await page.goto('/?tab=code');
  const status = page.locator('.editor-status');
  await expect(status).toContainText('Автосохранено');
  const editor = page.getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.press('Control+End');
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 100));
  await page.keyboard.insertText(' ');
  await expect(status).toContainText('Сохраняем…');
  await editor.press('Control+z');
  await expect(status).toContainText('Автосохранено');
});

test('a missing English chunk leaves the textbook usable and the retry restores English', async ({
  page,
}) => {
  await accounts(page);
  await page.addInitScript(() => localStorage.setItem('yosis.language.v1', 'en'));
  const english = /\/assets\/en-[^/]+\.js$|\/src\/i18n\/en\.ts(?:\?|$)/;
  await page.route(english, (route) => route.abort());
  await page.goto('/learn/verilog/not-practice');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('button', { name: 'Проверить', exact: true })).toBeVisible();
  const retry = page.getByRole('button', { name: 'Повторить загрузку перевода' });
  await expect(retry).toBeVisible();
  await page.unroute(english);
  await retry.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(retry).toHaveCount(0);
});

test('the course keeps an explicitly selected language through navigation and reload', async ({
  page,
}) => {
  await accounts(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
  });
  await page.goto('/learn?lang=en');
  await expect(page).toHaveURL(/\/learn\/[^/]+\/[^/]+\?lang=en$/);
  const start = page.url();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.url()).not.toBe(start);
  await expect(page).toHaveURL(/\?lang=en$/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('restoring the Verilog starter clears the current result and keeps lesson credit', async ({
  page,
}) => {
  await accounts(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      'yosis.learn.v2.draft.guest.not-practice',
      'module top(input a, output y); assign y = ~a; endmodule',
    );
  });
  await page.route('**/api/simulations', async (route) => {
    const { project, config } = route.request().postDataJSON() as {
      project: { files: { content: string }[] };
      config: {
        inputs: Record<string, string>;
        periodNs: number;
        cycles: number;
        stimuli?: { cycle: number; inputs: Record<string, string> }[];
      };
    };
    expect(project.files[0]!.content).toContain('~a');
    const changes = new Map([[0, config.inputs.a ?? '0']]);
    for (const { cycle, inputs } of config.stimuli ?? [])
      if (inputs.a !== undefined) changes.set(cycle, inputs.a);
    const vcd = [
      '$timescale 1ns $end',
      '$scope module dut $end',
      '$var wire 1 ! y $end',
      '$upscope $end',
      '$enddefinitions $end',
      ...[...changes].map(
        ([cycle, a]) => '#' + cycle * config.periodNs + '\n' + (a === '1' ? '0!' : '1!'),
      ),
      '#' + config.cycles * config.periodNs,
    ].join('\n');
    await route.fulfill({
      json: {
        id: 'inverter',
        status: 'success',
        vcd,
        ports: { y: { direction: 'output', bits: [1] } },
      },
    });
  });

  await page.goto('/learn/verilog/not-practice');
  const card = page.locator('.lc-body');
  const verdict = card.getByText('Все проверки прошли', { exact: false });
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(verdict).toBeVisible();
  await page.getByRole('button', { name: 'Остаться', exact: true }).click();
  await page.getByRole('button', { name: 'Вернуть заготовку', exact: true }).click();
  await expect(verdict).toHaveCount(0);
  await expect(card).toHaveAttribute('data-done', 'true');
});

test('English lessons inherit the document language', async ({ page }) => {
  await accounts(page);
  await page.goto('/learn/verilog/not-practice?lang=en');
  const card = page.locator('.lc-body');
  await expect(card).toBeVisible();
  expect(await card.evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe(
    'en',
  );
});
