import { expect, test } from '@playwright/test';

test('a sibling tab switches draft owners and discards the previous account’s delayed check', async ({
  page,
  context,
}) => {
  const user = (id: string) => ({ id, login: id, displayName: id, role: 'student' });
  let cookie: ReturnType<typeof user> | null = user('alice');
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: cookie } }));
  await context.route('**/api/auth/logout', (route) => {
    cookie = null;
    return route.fulfill({ json: { ok: true } });
  });
  await context.route('**/api/auth/login', (route) => {
    cookie = user(route.request().postDataJSON().login);
    return route.fulfill({ json: { user: cookie } });
  });
  await context.route('**/api/learn-progress/sync', (route) =>
    route.fulfill({ json: route.request().postDataJSON() }),
  );
  await context.route('**/api/learn-progress', (route) => route.fulfill({ json: { books: {} } }));
  await context.route('**/api/learn-progress/attempts', (route) =>
    route.fulfill({ json: { attempts: [] } }),
  );
  let attempts = 0;
  await context.route('**/api/learn-progress/attempt', (route) => {
    attempts++;
    return route.fulfill({ json: { ok: true } });
  });
  let markChecking!: () => void;
  const checking = new Promise<void>((resolve) => (markChecking = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/simulations', async (route) => {
    markChecking();
    await released;
    await route.fulfill({
      json: { id: 'delayed', status: 'error', failureKind: 'compile', error: 'Alice check' },
    });
  });
  await page.route('**/api/simulations/delayed/cancel', (route) => route.fulfill({ status: 204 }));

  try {
    await page.goto('/learn/verilog/not-practice?lang=ru');
    const lines = page.locator('.learn-sim-editor .view-lines');
    await expect(lines).toBeVisible();
    await lines.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('// Alice draft');
    await expect(lines).toContainText('// Alice draft');
    await page.getByRole('button', { name: 'Проверить', exact: true }).click();
    await checking;

    const sibling = await context.newPage();
    await sibling.goto('/learn/cabinet?lang=ru');
    await sibling.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Войти в аккаунт' })).toBeVisible();
    await expect(lines).not.toContainText('// Alice draft');

    await sibling.getByRole('button', { name: 'Войти в аккаунт' }).click();
    const login = sibling.getByRole('dialog');
    await login.getByLabel('Логин').fill('bob');
    await login.getByLabel('Пароль').fill('test password');
    await login.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Кабинет: bob' })).toBeVisible();

    const cancel = page.waitForRequest('**/api/simulations/delayed/cancel');
    release();
    await cancel;
    await expect(page.getByRole('button', { name: 'Проверить', exact: true })).toBeEnabled();
    await expect(page.getByText('Alice check')).toHaveCount(0);
    expect(attempts).toBe(0);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('yosis.learn.v2.draft.user:alice.not-practice'),
      ),
    ).toBe('// Alice draft');
  } finally {
    release();
  }
});

test('the level reflects progress from another book in a sibling tab', async ({
  page,
  context,
}) => {
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: null } }));
  await page.goto('/learn/verilog/register-edge?lang=ru');
  const level = page.locator('.lc-level');
  await expect(level).toHaveAttribute('title', /0 очков/);
  const sibling = await context.newPage();
  await sibling.goto('/learn/verilog/register-edge?lang=ru');
  await sibling.evaluate(() => {
    localStorage.setItem(
      'yosis.learn.v3.guest.book.schematic.progress',
      JSON.stringify({ done: ['circuit-not'], skipped: [], quiz: {} }),
    );
  });
  await expect(level).toHaveAttribute('title', /[1-9]\d* оч/);
});
