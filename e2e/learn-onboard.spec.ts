import { expect, test } from '@playwright/test';

test('a lesson ends on the board: pins are chosen and the project opens in the studio', async ({
  page,
}, testInfo) => {
  await page.goto('/learn/verilog/v-assign-practice');
  const step = page.getByRole('region', { name: 'Теперь на настоящей плате' });
  await step.scrollIntoViewIfNeeded();
  const open = step.getByRole('button', { name: 'Открыть в студии и загрузить на плату' });
  await expect(open).toBeDisabled();
  await step.getByLabel('s1', { exact: true }).selectOption('15');
  await step.getByLabel('led', { exact: true }).selectOption('16');
  await expect(step.getByRole('status')).toContainText('s1');
  await step.getByLabel('s1', { exact: true }).selectOption('88');
  await expect(open).toBeEnabled();
  await step.getByText('Проверил на плате: что должно быть и почему').click();
  await expect(step.getByRole('row')).toHaveCount(3);
  await step.screenshot({ path: testInfo.outputPath('step.png') });
  await open.click();
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  await expect(page.getByRole('tab', { name: 'Кристалл' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.screenshot({ path: testInfo.outputPath('studio.png') });
  await page.getByRole('tab', { name: /^Выводы/ }).click();
  await expect(page.getByRole('tab', { name: /^Выводы/ })).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath('pins.png') });
});
