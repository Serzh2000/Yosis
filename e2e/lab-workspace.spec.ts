import { expect, test } from '@playwright/test';

test('desktop lab keeps the toolbar in one row and groups the library and help', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1659, height: 1021 });
  await page.goto('/?tab=virtual&lang=ru');
  const lab = page.getByRole('region', { name: 'Лаборатория' }).last();
  const toolbar = lab.getByRole('toolbar', { name: 'Инструменты лаборатории' });
  const run = toolbar.getByRole('group', { name: 'Ход времени' });
  await expect(run.getByRole('button', { name: 'Пауза' })).toBeEnabled({ timeout: 60_000 });
  await expect(run.getByRole('combobox', { name: 'Скорость' })).toBeVisible();
  const keys = toolbar.getByRole('group', { name: 'Кнопки платы' });
  await expect(keys.getByRole('button', { name: 'S1' })).toBeVisible();
  await expect(keys.getByRole('button', { name: 'S2' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Показать всё' })).toHaveCount(0);
  await expect(lab.getByRole('button', { name: 'Показать весь стол', exact: true })).toBeVisible();
  const library = lab.getByRole('complementary', { name: 'Детали', exact: true });
  const search = library.getByRole('searchbox', { name: 'Поиск детали' });
  for (const width of [1659, 970]) {
    await page.setViewportSize({ width, height: 1021 });
    const rows = await toolbar
      .locator(':scope > div')
      .evaluateAll((groups) =>
        groups
          .map((group) => group.getBoundingClientRect())
          .map(({ top, height }) => top + height / 2),
      );
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(2);
    const libraryBounds = (await library.boundingBox())!;
    const searchBounds = (await library.locator('.lab-search').boundingBox())!;
    expect(searchBounds.x + searchBounds.width).toBeLessThan(libraryBounds.x + libraryBounds.width);
  }
  await page.setViewportSize({ width: 1659, height: 1021 });

  await expect(library.getByRole('heading', { name: 'Детали', exact: true })).toBeVisible();
  await search.fill('DHT11');
  const sensor = library.getByRole('button', {
    name: 'Добавить деталь: Датчик DHT11',
    exact: true,
  });
  await expect(sensor).toBeVisible();
  const thumbnail = sensor.locator('img');
  await expect(thumbnail).toHaveAttribute('alt', '');
  await expect(thumbnail).toHaveAttribute('draggable', 'false');
  await expect
    .poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await search.fill('made-up-part');
  await expect(library.getByRole('status')).toHaveText('Детали не найдены.');
  await search.fill('');
  await expect(library.getByRole('button', { name: /^Датчики\s+\d+$/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  const details = lab.getByRole('complementary', { name: 'Детали стола' });
  const instructions = details.getByText(/встанет на макетную плату/);
  await expect(instructions).toBeHidden();
  const help = details.getByText('Как пользоваться', { exact: true });
  await help.click();
  await expect(instructions).toBeVisible();
  await help.click();
  await expect(instructions).toBeHidden();
  const usb = details.getByText('USB-терминал платы', { exact: true }).first();
  await usb.click();
  await expect(details.getByText(/Выводы 69/)).toBeVisible();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('lab keeps time controls and board keys reachable while other tools fold', async ({
    page,
  }) => {
    await page.goto('/?tab=virtual&lang=ru');
    const lab = page.getByRole('region', { name: 'Лаборатория' }).last();
    const toolbar = lab.getByRole('toolbar', { name: 'Инструменты лаборатории' });
    const run = toolbar.getByRole('group', { name: 'Ход времени' });
    await expect(run.getByRole('button', { name: 'Пауза' })).toBeEnabled({ timeout: 60_000 });
    const speed = run.getByRole('combobox', { name: 'Скорость' });
    await expect(speed).toBeHidden();
    const key = toolbar.getByRole('button', { name: 'S1' });
    await expect(key).toBeInViewport();
    expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const more = toolbar.getByRole('button', { name: 'Ещё' });
    await more.tap();
    await expect(speed).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Показать всё' })).toBeVisible();
    await speed.selectOption('20');
    await expect(speed).toHaveValue('20');
    await more.tap();
    await expect(speed).toBeHidden();
    const overflows = await toolbar.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    );
    expect(overflows).toBe(false);
  });
});
