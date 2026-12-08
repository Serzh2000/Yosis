import { expect, test, type Page } from '@playwright/test';
import type { Project } from '../shared/types';

const startScreen = (page: Page) => page.getByRole('main', { name: 'С чего начнём?' });
const projectWindow = (page: Page) => page.getByRole('dialog', { name: 'Проекты', exact: true });

async function savedProjectNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const name = 'yosis.projects.v2';
    // Reading the test's baseline must not create a database on a fresh visit.
    if (!(await indexedDB.databases()).some((database) => database.name === name)) return [];
    return new Promise<string[]>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const database = open.result;
        const read = database.transaction('summaries').objectStore('summaries').getAll();
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result.map((project) => project.name));
        database.close();
      };
    });
  });
}

test('the home screen waits for a choice and opens the requested project view', async ({
  page,
}) => {
  await page.goto('/');
  const start = startScreen(page);
  const projects = projectWindow(page);
  await expect(start.getByRole('heading', { level: 1 })).toHaveText('С чего начнём?');
  await expect(start.getByRole('link', { name: 'Учебник Logra', exact: true })).toBeVisible();
  await expect(start.getByRole('link', { name: 'Продолжить проект', exact: true })).toHaveCount(0);
  await expect(projects).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
  expect(await savedProjectNames(page)).toEqual([]);
  await page.reload();
  await expect(start).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  expect(await savedProjectNames(page)).toEqual([]);

  await start.getByRole('button', { name: /^Готовые примеры/ }).click();
  await expect(projects.getByRole('button', { name: 'Выбрать этот пример' })).toBeVisible();

  await page.goto('/');
  await start.getByRole('button', { name: /^Мои проекты/ }).click();
  await expect(projects.getByRole('heading', { name: 'Мои проекты', exact: true })).toBeVisible();

  await page.goto('/');
  await start.getByRole('button', { name: /^Создать проект/ }).click();
  await expect(projects.getByRole('button', { name: /^С нуля/ })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть студию', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Код/ })).toHaveAttribute('aria-selected', 'true');
  await expect(start).toHaveCount(0);
  await expect(projects).toHaveCount(0);
});

test('a language preference does not count as a workspace link', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 768 });
  await page.goto('/?lang=ru');
  await expect(startScreen(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.goto('/?lang=en');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
    'Where do we start?',
  );
  await expect(page.getByRole('link', { name: 'Logra textbook', exact: true })).toHaveAttribute(
    'href',
    '/learn?lang=en',
  );
  await expect(projectWindow(page)).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('?lang=en');
  expect(await savedProjectNames(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('resume opens the browsing session’s last project instead of the newest library item', async ({
  page,
}) => {
  const earlier: Project = {
    name: 'Блок таймера',
    board: 'tangnano20k',
    top: 'top',
    files: [{ name: 'top.v', content: 'module top(output led); assign led = 1; endmodule' }],
  };
  const newer = { ...earlier, name: 'Новый синтез' };
  await page.addInitScript(
    ({ earlier, newer }) => {
      if (sessionStorage.getItem('studio-start-fixture')) return;
      sessionStorage.setItem('studio-start-fixture', 'true');
      localStorage.setItem('yosis.projects.v1', JSON.stringify({ earlier, newer }));
      localStorage.setItem('yosis.current.v1', JSON.stringify(earlier));
    },
    { earlier, newer },
  );

  await page.goto('/');
  const start = startScreen(page);
  const resume = start.getByRole('link', { name: 'Продолжить проект', exact: true });
  await expect(resume).toHaveAccessibleDescription(earlier.name);
  await expect(resume).toHaveAttribute('href', /[?&]project=[0-9a-f-]{36}/);
  const target = new URL((await resume.getAttribute('href'))!, page.url());
  expect(new URL(page.url()).search).toBe('');
  expect((await savedProjectNames(page)).sort()).toEqual([earlier.name, newer.name].sort());

  await resume.click();
  await expect(page.locator('.project-switcher')).toHaveText(earlier.name);
  await expect(start).toHaveCount(0);
  await expect(projectWindow(page)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('project')).toBe(target.searchParams.get('project'));

  await page.goto(`/?project=${target.searchParams.get('project')}`);
  await expect(page.locator('.project-switcher')).toHaveText(earlier.name);
  await expect(start).toHaveCount(0);
  await expect(projectWindow(page)).toHaveCount(0);
});

test('direct tab and lesson links enter the workspace immediately', async ({ page }) => {
  await page.goto('/?tab=constraints');
  await expect(page.getByRole('tab', { name: /^Выводы/ })).toHaveAttribute('aria-selected', 'true');
  await expect(startScreen(page)).toHaveCount(0);
  await expect(projectWindow(page)).toHaveCount(0);

  await page.goto('/?tab=lessons&lesson=not');
  await expect(page.locator('.project-switcher')).toBeVisible();
  await expect(page).toHaveURL(/[?&]lesson=not(?:&|$)/);
  await expect(startScreen(page)).toHaveCount(0);
  await expect(projectWindow(page)).toHaveCount(0);

  await page.goto('/?lesson=not');
  await expect(page.locator('.project-switcher')).toBeVisible();
  await expect(startScreen(page)).toHaveCount(0);
  await expect(projectWindow(page)).toHaveCount(0);
});
