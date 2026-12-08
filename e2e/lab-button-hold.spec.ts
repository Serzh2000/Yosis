import { expect, test } from '@playwright/test';

test('a held board button stays pressed while another button is pressed and released', async ({
  page,
}) => {
  await page.goto('/?tab=virtual');
  const lab = page.getByRole('region', { name: 'Лаборатория' }).last();

  const keys = lab.getByRole('group', { name: 'Кнопки платы' });
  const s1 = keys.getByRole('button', { name: 'S1', exact: true });
  const s2 = keys.getByRole('button', { name: 'S2', exact: true });
  await expect(s1).toBeEnabled({ timeout: 60_000 });
  await expect(s1).toHaveAttribute('aria-pressed', 'false');
  await expect(s2).toHaveAttribute('aria-pressed', 'false');

  await s1.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Удерживать кнопку' }).click();
  await expect(s1).toHaveAttribute('aria-pressed', 'true');

  await s2.hover();
  await page.mouse.down();
  try {
    await expect(s2).toHaveAttribute('aria-pressed', 'true');
    await expect(s1).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await page.mouse.up();
  }
  await expect(s2).toHaveAttribute('aria-pressed', 'false');
  await expect(s1).toHaveAttribute('aria-pressed', 'true');

  await s1.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Отпустить кнопку' }).click();
  await expect(s1).toHaveAttribute('aria-pressed', 'false');
});
