import { expect, test } from '@playwright/test';

test('the startup screen opens the standalone textbook with account controls', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: null } }));
  await page.goto('/');
  const start = page.getByRole('main', { name: 'С чего начнём?' });
  const textbook = start.getByRole('link', { name: 'Учебник Logra', exact: true });
  await expect(textbook).toHaveAttribute('href', '/learn');
  await textbook.click();
  await expect(page).toHaveURL(/\/learn\/verilog\/[\w-]+$/);
  await expect(page.getByRole('region', { name: /Книга «Verilog и плата»/ })).toBeVisible();
  await page.getByRole('link', { name: 'К студии' }).click();
  await expect(start).toBeVisible();

  // A lesson link works directly, with the same navigation and sign-in controls.
  await page.goto('/learn/verilog/not-practice');
  const header = page.getByRole('banner');
  const account = header.getByRole('button', { name: 'Войти в аккаунт' });
  await expect(header.getByRole('link', { name: 'К студии' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Логический инвертор' })).toBeVisible();
  await account.click();
  const signIn = page.getByRole('dialog', { name: 'Вход', exact: true });
  await expect(signIn.getByLabel('Логин', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(signIn).toHaveCount(0);

  for (const width of [1366, 320]) {
    await page.setViewportSize({ width, height: 768 });
    await expect
      .poll(() =>
        header.evaluate(
          (element) =>
            element.scrollWidth <= element.clientWidth &&
            document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    await expect(account).toBeInViewport();
  }
});

test('the studio textbook link returns to the same project and workspace', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('main', { name: 'С чего начнём?' })
    .getByRole('button', { name: /^Создать проект/ })
    .click();
  const projects = page.getByRole('dialog', { name: 'Проекты' });
  await projects.getByRole('button', { name: /^С нуля/ }).click();
  await projects.getByLabel('Название проекта').fill('Учебник и проект');
  await projects.getByRole('button', { name: 'Далее', exact: true }).click();
  await projects.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(projects).toHaveCount(0);

  const pins = page.getByRole('tab', { name: /^Выводы/ });
  await pins.click();
  await expect(page).toHaveURL(/[?&]tab=constraints(?:&|$)/);
  const projectId = new URL(page.url()).searchParams.get('project');
  expect(projectId).toMatch(/^[\da-f-]{36}$/);

  await page.getByRole('link', { name: 'Учебник', exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/verilog\/[\w-]+$/);
  await page.getByRole('link', { name: 'К студии' }).click();
  await expect(pins).toHaveAttribute('aria-selected', 'true');
  const returned = new URL(page.url()).searchParams;
  expect(returned.get('project')).toBe(projectId);
  expect(returned.get('tab')).toBe('constraints');
});
