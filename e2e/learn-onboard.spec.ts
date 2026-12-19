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

test('every other task can be tried on the board with the learner’s own answer', async ({
  page,
}, testInfo) => {
  await page.goto('/learn/verilog/counter-practice');
  const panel = page.locator('.learn-onboard-task');
  await panel.locator('summary').click();
  await expect(panel.getByRole('listitem').first()).toContainText('2 Гц');
  await expect(panel.getByRole('listitem')).toContainText([/clk/, /rst|reset/, /LED0/]);
  await panel.screenshot({ path: testInfo.outputPath('task.png') });
  await panel.getByRole('button', { name: 'Открыть в студии и загрузить на плату' }).click();
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  await expect(page.getByRole('tab', { name: 'Кристалл' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
