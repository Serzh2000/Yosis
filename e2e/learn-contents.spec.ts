import { expect, test } from '@playwright/test';

test('the textbook contents locates lessons and resumes the exact current page', async ({
  page,
}) => {
  await page.goto('/learn/verilog/not-practice');
  const open = page.getByRole('button', { name: 'Оглавление', exact: true });
  const contents = page.getByRole('dialog', { name: 'Оглавление', exact: true });
  await open.click();

  const search = contents.getByRole('searchbox', { name: 'Найти главу или урок' });
  await expect(search).toBeFocused();
  await expect(contents.getByRole('button', { name: /Логика и данные/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(contents.getByRole('button', { name: /Verilog с нуля/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  await search.fill('параметры');
  await expect(contents.getByRole('heading', { name: /Verilog с нуля/ })).toBeVisible();
  await expect(contents.getByRole('button', { name: /^Параметры/ })).toBeVisible();
  await search.fill('не-существующий-урок');
  await expect(contents.getByRole('status')).toContainText('Ничего не найдено');
  await search.clear();

  await contents.getByRole('button', { name: 'Продолжить урок', exact: true }).click();
  await expect(contents).toHaveCount(0);
  await expect(page).toHaveURL(/\/learn\/verilog\/not-practice$/);

  // «Справочник» of the Verilog book opens its reference: the first page is the board by pins.
  await open.click();
  await contents.getByRole('button', { name: 'Справочник', exact: true }).click();
  await expect(contents).toHaveCount(0);
  await expect(page).toHaveURL(/\/learn\/verilog\/ref-board$/);
  await expect(page.getByRole('heading', { name: 'Плата Tang Nano 20K по выводам' })).toBeVisible();

  await open.click();
  await page.keyboard.press('Escape');
  await expect(contents).toHaveCount(0);
  await expect(open).toBeFocused();
});
