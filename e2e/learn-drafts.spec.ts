import { expect, test, type Page } from '@playwright/test';

const key = 'yosis.learn.v2.draft.guest.not-practice';
const lines = (page: Page) => page.locator('.learn-sim-editor .view-lines');
const saved = (page: Page) => page.evaluate((name) => localStorage.getItem(name), key);
async function openTask(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: null } }));
  await page.goto('/learn/verilog/not-practice?lang=ru');
  await expect(lines(page)).toBeVisible();
}
async function replaceCode(page: Page, text: string) {
  await page.locator('.learn-sim-editor .monaco-editor').first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(text);
  await expect(lines(page)).toContainText(text);
}

test('a failed draft write survives HDL changes and lesson navigation until retry', async ({
  page,
}) => {
  await openTask(page);
  await replaceCode(page, '// previous');
  await expect.poll(() => saved(page)).toBe('// previous');
  await page.evaluate((name) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (
        k === name &&
        v.includes('pending') &&
        !document.documentElement.hasAttribute('data-allow-write')
      )
        throw new DOMException('full', 'QuotaExceededError');
      write.call(this, k, v);
    };
  }, key);
  await replaceCode(page, '// pending');
  await expect(page.getByRole('button', { name: 'Скачать мои правки' })).toBeVisible();
  for (const name of ['SystemVerilog', 'Verilog']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(lines(page)).toContainText('// pending');
  }
  for (const [task, contains] of [
    ['and-practice', false],
    ['not-practice', true],
  ] as const) {
    await page.evaluate((id) => {
      history.pushState(null, '', '/learn/verilog/' + id);
      dispatchEvent(new PopStateEvent('popstate'));
    }, task);
    if (contains) await expect(lines(page)).toContainText('// pending');
    else await expect(lines(page)).not.toContainText('// pending');
  }
  expect(await saved(page)).toBe('// previous');
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-allow-write', 'true');
  });
  await page.getByRole('button', { name: 'Повторить сохранение' }).click();
  await expect.poll(() => saved(page)).toBe('// pending');
  await expect(page.getByRole('button', { name: 'Скачать мои правки' })).toHaveCount(0);
});

test('two editors preserve both draft versions and allow an explicit reload', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await openTask(page);
  await openTask(other);
  await replaceCode(page, '// newer');
  await expect.poll(() => saved(page)).toBe('// newer');
  await replaceCode(other, '// local');
  await expect(other.getByText(/В другой вкладке черновик изменился/)).toBeVisible();
  expect(await saved(other)).toBe('// newer');
  const download = other.waitForEvent('download');
  await other.getByRole('button', { name: 'Скачать мои правки' }).click();
  expect((await download).suggestedFilename()).toBe('not-practice.v');
  other.once('dialog', (dialog) => dialog.accept());
  await other.getByRole('button', { name: 'Открыть сохранённую версию' }).click();
  await expect(lines(other)).toContainText('// newer');
  await expect(other.getByText(/В другой вкладке черновик изменился/)).toHaveCount(0);
});
