import { expect, test, type Page } from '@playwright/test';

const projectWindow = (page: Page) => page.getByRole('dialog', { name: 'Проекты', exact: true });
const sectionButton = (page: Page, name: string) =>
  projectWindow(page)
    .getByRole('navigation', { name: 'Разделы проектов' })
    .getByRole('button', { name, exact: true });
const titles = ['Создание', 'Мои проекты', 'Текущий проект', 'Синхронизация'];

/** Exactly one section is pressed: the one that has just been opened. */
async function expectSection(page: Page, name: string) {
  for (const title of titles)
    await expect(sectionButton(page, title)).toHaveAttribute(
      'aria-pressed',
      String(title === name),
    );
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('the project window switches sections, keeps the wizard and reports an action in its section', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = projectWindow(page);
  await expect(hub).toBeVisible();
  await expectSection(page, 'Создание');
  const choices = hub.getByRole('heading', { name: 'С чего начнём?', exact: true });
  await expect(choices).toBeVisible();

  // A draft of the wizard survives a walk through the other sections.
  await hub.getByRole('button', { name: /^С нуля/ }).click();
  await hub.getByLabel('Название проекта').fill('Моя схема');
  await sectionButton(page, 'Мои проекты').click();
  await expect(hub.getByRole('heading', { name: 'Мои проекты', exact: true })).toBeFocused();
  await expectSection(page, 'Мои проекты');
  await sectionButton(page, 'Создание').click();
  await expect(hub.getByLabel('Название проекта')).toHaveValue('Моя схема');
  await hub.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(choices).toBeFocused();
  await hub.getByRole('button', { name: /^На основе примера/ }).click();
  await expect(hub.getByRole('heading', { name: 'Готовые примеры', exact: true })).toBeFocused();
  await hub.getByRole('button', { name: 'К выбору начала' }).click();
  await expect(choices).toBeFocused();

  // Each action reports under the section that holds its button.
  const currentName = `e2e-current-${Date.now()}`;
  await sectionButton(page, 'Текущий проект').click();
  const saving = hub.getByRole('region', { name: 'Сохранение проекта', exact: true });
  const exporting = hub.getByRole('region', { name: 'Экспорт и ссылки', exact: true });
  await saving.getByLabel('Название проекта').fill(currentName);
  await saving.getByRole('button', { name: 'Сохранить название', exact: true }).click();
  await expect(saving.getByRole('status')).toHaveText('Название сохранено.');
  await expect(hub.locator('.project-hub-open-project strong')).toHaveText(currentName);
  await exporting.getByRole('button', { name: 'Ссылка на вкладку', exact: true }).click();
  await expect(exporting.getByRole('status')).toHaveText(
    'Ссылка скопирована. Для передачи исходников используйте экспорт проекта.',
  );
  await expect(saving.getByRole('status')).toHaveCount(0);

  // The server section arrives later than the switch; its heading still takes focus.
  await sectionButton(page, 'Синхронизация').click();
  const sync = page.getByRole('region', { name: 'Проекты и прогресс на сервере', exact: true });
  await expect(
    sync.getByRole('heading', { name: 'Проекты и прогресс на сервере', exact: true }),
  ).toBeFocused();
  await expectSection(page, 'Синхронизация');

  await hub.getByRole('button', { name: 'Закрыть проекты', exact: true }).click();
  await expect(hub).toHaveCount(0);
  await expect(page.locator('.project-switcher')).toHaveText(currentName);
  expect(errors).toEqual([]);
});

test('the library copies, renames and deletes projects without leaving the project window', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const hub = projectWindow(page);
  const projectName = `e2e-library-${Date.now()}`;
  await hub.getByRole('button', { name: /^С нуля/ }).click();
  await hub.getByLabel('Название проекта').fill(projectName);
  await hub.getByRole('button', { name: 'Далее' }).click();
  await hub.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await expect(hub).toHaveCount(0);
  await expect(page.locator('.project-switcher')).toHaveText(projectName);

  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await sectionButton(page, 'Мои проекты').click();
  const open = (name: string) => hub.getByRole('button', { name: `Открыть ${name}`, exact: true });
  await expect(open(projectName)).toHaveAttribute('aria-current', 'true');
  // One submission of the wizard makes exactly one project.
  await expect(hub.getByRole('button', { name: /^Открыть e2e-library-/ })).toHaveCount(1);

  // A copy starts from the name of its source and opens in the studio.
  const copyButton = hub.getByRole('button', {
    name: `Создать копию ${projectName}`,
    exact: true,
  });
  await copyButton.click();
  const nameField = hub.getByLabel('Название', { exact: true });
  const copyName = await nameField.inputValue();
  expect(copyName).toContain(projectName);
  await hub.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(hub).toHaveCount(0);
  await expect(page.locator('.project-switcher')).toHaveText(copyName);

  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  await sectionButton(page, 'Мои проекты').click();
  await expect(open(copyName)).toHaveAttribute('aria-current', 'true');
  const renamedName = `e2e-renamed-${Date.now()}`;
  await hub.getByRole('button', { name: `Переименовать ${copyName}`, exact: true }).click();
  await nameField.fill(renamedName);
  await hub.getByRole('button', { name: 'Сохранить название', exact: true }).click();
  await expect(open(renamedName)).toBeVisible();
  await expect(open(copyName)).toHaveCount(0);
  // The row kept its identity, so the focus returns to the same button under its new name.
  await expect(
    hub.getByRole('button', { name: `Переименовать ${renamedName}`, exact: true }),
  ).toBeFocused();

  // Deleting waits for a confirmation that starts on the safe choice.
  await hub.getByRole('button', { name: `Удалить ${projectName}`, exact: true }).click();
  await expect(
    hub.getByRole('heading', { name: `Удалить «${projectName}»?`, exact: true }),
  ).toBeVisible();
  await expect(hub.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused();
  await hub.getByRole('button', { name: 'Удалить проект', exact: true }).click();
  await expect(open(projectName)).toHaveCount(0);
  // The row of the deleted project is gone, so the focus goes to the creation button.
  await expect(hub.getByRole('button', { name: 'Новый проект', exact: true })).toBeFocused();

  await hub.getByRole('button', { name: 'Новый проект', exact: true }).click();
  await expect(hub.getByRole('heading', { name: 'С чего начнём?', exact: true })).toBeFocused();
  await expectSection(page, 'Создание');
  await hub.getByRole('button', { name: 'Закрыть проекты', exact: true }).click();
  await expect(page.locator('.project-switcher')).toHaveText(renamedName);
  expect(errors).toEqual([]);
});

/** The labels of the four sections in one row: nothing is cut and no text is under 12px. */
async function sectionLabels(page: Page) {
  return sectionButton(page, titles[0])
    .locator('..')
    .evaluate((nav) =>
      [...nav.querySelectorAll('button')].map((button) => {
        const label = button.querySelector('span')!;
        const box = button.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(label);
        const ink = text.getBoundingClientRect();
        return {
          top: Math.round(box.top),
          height: box.height,
          font: parseFloat(getComputedStyle(button).fontSize),
          fits: ink.left >= box.left && ink.right <= box.right,
        };
      }),
    );
}

for (const width of [390, 320]) {
  test.describe(`phone ${width}px: project window`, () => {
    test.use({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });
    // A cold server needs a while for the first paint.
    const FIRST = { timeout: 30_000 };

    test('every section fits the screen and the section labels stay whole', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/');
      await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
      const hub = projectWindow(page);
      await expect(hub).toBeVisible(FIRST);
      expect(await noSideScroll(page)).toBe(true);

      const labels = await sectionLabels(page);
      expect(labels).toHaveLength(4);
      expect(new Set(labels.map((label) => label.top)).size).toBe(1);
      for (const label of labels) {
        expect(label.height).toBeGreaterThanOrEqual(44);
        expect(label.font).toBeGreaterThanOrEqual(12);
        expect(label.fits).toBe(true);
      }

      for (const title of [...titles].reverse()) {
        await sectionButton(page, title).click();
        await expectSection(page, title);
        await expect(
          hub.locator('.project-hub-content h2, .project-hub-content h3').first(),
        ).toBeFocused();
        expect(await noSideScroll(page), `no side scroll on ${title}`).toBe(true);
        expect(
          await hub
            .locator('.project-hub-content')
            .evaluate((pane) => pane.scrollWidth <= pane.clientWidth),
          `the section ${title} fits the width`,
        ).toBe(true);
      }

      await hub.getByRole('button', { name: 'Закрыть проекты', exact: true }).click();
      await expect(hub).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });
}
