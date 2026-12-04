import { expect, test } from '@playwright/test';

test('manual sensor settings survive temporary tools and can be undone', async ({ page }) => {
  await page.goto('/?tab=virtual');
  const dialog = page.getByRole('dialog', { name: 'Проекты' });
  const lab = page.getByRole('region', { name: 'Лаборатория' }).last();
  await expect(dialog.or(lab).first()).toBeVisible({ timeout: 20000 });
  if (await dialog.isVisible()) await page.keyboard.press('Escape');
  const card = lab.getByRole('region', { name: 'Выбранное' });
  await lab.getByRole('button', { name: /^Датчики\s+\d+$/ }).click();
  await lab
    .getByRole('button', { name: 'Добавить деталь: Датчик освещённости', exact: true })
    .click();
  const light = card.getByRole('slider', { name: 'Освещённость' });
  await light.fill('24');
  await expect(light).toHaveValue('24');
  await card.getByRole('button', { name: 'Фонарик', exact: true }).click();
  await expect(card.getByText('С воздействием: 100 %')).toBeVisible();
  await expect(light).toHaveValue('24');
  await lab.getByRole('button', { name: 'Воздействия на датчики' }).click();
  await lab
    .getByRole('group', { name: 'Воздействия на датчики' })
    .getByRole('button', { name: 'Фонарик', pressed: true, exact: true })
    .click();
  await expect(card.getByText('С воздействием: 100 %')).toHaveCount(0);
  await expect(light).toHaveValue('24');
  await lab.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(light).toHaveValue('50');

  await lab.getByRole('button', { name: 'Добавить деталь: Датчик DHT11', exact: true }).click();
  const temp = card.getByRole('slider', { name: 'Температура' });
  const humidity = card.getByRole('slider', { name: 'Влажность' });
  await temp.fill('31');
  await humidity.fill('64');
  await expect(temp).toHaveValue('31');
  await expect(humidity).toHaveValue('64');
  await card.getByRole('button', { name: 'Вода', exact: true }).click();
  await expect(card.getByText('С воздействием: 90 %')).toBeVisible();
  await expect(humidity).toHaveValue('64');
});

test('the light sensor and MCP3008 example opens as a runnable bench', async ({ page }) => {
  await page.goto('/');
  const projects = page.getByRole('dialog', { name: 'Проекты' });
  await projects.getByRole('button', { name: /^На основе примера/ }).click();
  await projects.getByRole('button', { name: /^Все уровни/ }).click();
  const exampleTitle = 'Датчик освещённости: напряжение через АЦП MCP3008';
  await projects.getByLabel('Найти пример').fill(exampleTitle);
  await projects.getByRole('button', { name: new RegExp(exampleTitle) }).click();
  await projects.getByRole('button', { name: 'Выбрать этот пример' }).click();
  await projects.getByRole('button', { name: 'Далее', exact: true }).click();
  await projects.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await page.getByRole('tab', { name: 'Лаборатория', exact: true }).click();
  const lab = page.getByRole('region', { name: 'Лаборатория' }).last();
  await expect(lab.getByRole('status').filter({ hasText: 'Время на плате' })).toBeVisible({
    timeout: 60000,
  });
  await expect(lab.getByRole('alert')).toHaveCount(0);
  await expect(lab.getByRole('application', { name: /Монтажный стол/ })).toBeVisible();
});
