import { expect, test } from '@playwright/test';
import { blocks, categories, emptyCircuit, library } from '../shared/schematic';
import type { Project } from '../shared/types';

test.use({ viewport: { width: 1440, height: 900 } });

test('every palette preset has a readable card and opens the matching symbol and properties', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const project: Project = {
    name: 'catalog',
    board: 'tangnano20k',
    top: 'top',
    files: [{ name: 'top.ysch', content: JSON.stringify(emptyCircuit()) }],
  };
  await page.addInitScript((value) => {
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=design&lang=ru');
  const canvas = page.getByRole('group', { name: 'Конструктор логической схемы' });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const palette = page.locator('.circuit-palette');
  const card = palette.getByRole('tooltip');
  const properties = page.locator('.circuit-inspector .circuit-properties');
  const nodes = canvas.locator('.circuit-node');
  await expect(palette.locator('li button')).toHaveCount(library.length);
  // After filtering the top result may change while the cursor is still at the same location.
  const search = palette.getByRole('searchbox');
  for (const title of ['НЕ (NOT)', 'Кнопка S2', 'Константа']) {
    await search.fill(title);
    await palette.getByRole('button', { name: title, exact: true }).hover();
    await expect(card.locator('strong')).toHaveText(title);
  }
  await search.hover();
  await search.clear();
  await expect(card).toBeHidden();

  for (const category of categories) {
    const summary = palette.locator('summary').filter({ hasText: category.title });
    if (!(await summary.evaluate((el) => el.parentElement!.hasAttribute('open'))))
      await summary.click();
    for (const entry of library.filter((item) => item.category === category.id)) {
      await test.step(entry.title, async () => {
        const button = palette.getByRole('button', { name: entry.title, exact: true });
        await button.hover();
        await expect(card.locator('strong')).toHaveText(entry.title);
        await expect(card.locator(':scope > p')).toHaveText(entry.help);
        await expect(card.getByRole('img', { name: `Символ: ${entry.title}` })).toBeVisible();
        if (entry.sketch) await expect(card.locator('.entry-sketch')).toBeVisible();
        await expect.soft(card).toBeInViewport({ ratio: 0.9999 });

        await button.click();
        await expect(nodes).toHaveCount(1);
        await expect(nodes).toBeInViewport();
        await expect(properties).toBeVisible();
        const def = blocks[entry.kind];
        await expect(properties.locator(':scope > p').first()).toHaveText(def.help);
        const params = { ...def.defaults, ...entry.params };
        expect
          .soft(await properties.locator('.prop-preview p').first().textContent())
          .toBe(def.describe(params));
        await expect(nodes.locator('[data-pin]')).toHaveCount(def.pins(params).length);
        // Always test the first insertion. In particular S2 must work with both buttons free.
        await canvas.press('Control+z');
        await expect(nodes).toHaveCount(0);
      });
    }
  }
  expect(errors).toEqual([]);
});
