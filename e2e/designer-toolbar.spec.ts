import { expect, test, type Locator, type Page } from '@playwright/test';
import { circuitExamples } from '../shared/circuit-examples';
import type { Project } from '../shared/types';

const project: Project = {
  name: 'designer-toolbar',
  board: 'tangnano20k',
  top: 'top',
  files: [
    {
      name: 'top.ysch',
      content: JSON.stringify(circuitExamples.find((item) => item.id === 'button-led')!.build()),
    },
  ],
};

async function seedDesigner(page: Page, lang: 'ru' | 'en') {
  await page.addInitScript(
    (value) => localStorage.setItem('yosis.current.v1', JSON.stringify(value)),
    project,
  );
  await page.goto(`/?tab=design&lang=${lang}`, { waitUntil: 'domcontentloaded' });
}

async function openDesigner(page: Page) {
  await seedDesigner(page, 'ru');
  const canvas = page.getByRole('group', { name: 'Конструктор логической схемы' });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const toolbar = page.getByRole('toolbar', { name: 'Инструменты конструктора', exact: true });
  const button = (name: string) => toolbar.getByRole('button', { name, exact: true });
  const search = toolbar.getByRole('searchbox', { name: 'Найти элемент по имени', exact: true });
  return { canvas, toolbar, button, search, more: button('Ещё инструменты') };
}

async function expectOneRow(toolbar: Locator, minButtonSize = 0) {
  await expect(toolbar).toBeVisible();
  const layout = await toolbar.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const controls = Array.from(element.querySelectorAll('button, input[type="search"]'))
      .filter((control) => control.getClientRects().length)
      .map((control) => {
        const { left, right, top, bottom, width, height } = control.getBoundingClientRect();
        return {
          name: control.getAttribute('aria-label') ?? control.textContent?.trim(),
          left,
          right,
          top,
          bottom,
          width,
          height,
          isButton: control.tagName === 'BUTTON',
        };
      })
      .sort((a, b) => a.left - b.left);
    const { left, right, top, bottom } = bounds;
    return {
      bounds: { left, right, top, bottom },
      controls,
      scroll: element.scrollWidth - element.clientWidth,
    };
  });
  expect(layout.scroll).toBeLessThanOrEqual(1);
  const middle = (layout.bounds.top + layout.bounds.bottom) / 2;
  for (const [index, control] of layout.controls.entries()) {
    expect(control.left, control.name).toBeGreaterThanOrEqual(layout.bounds.left - 1);
    expect(control.right, control.name).toBeLessThanOrEqual(layout.bounds.right + 1);
    expect(Math.abs((control.top + control.bottom) / 2 - middle), control.name).toBeLessThanOrEqual(
      2,
    );
    if (index > 0) {
      expect(layout.controls[index - 1].right - control.left, control.name).toBeLessThanOrEqual(1);
    }
    if (control.isButton) {
      expect(control.width, control.name).toBeGreaterThanOrEqual(minButtonSize);
      expect(control.height, control.name).toBeGreaterThanOrEqual(minButtonSize);
    }
  }
}

for (const width of [1659, 1384, 970, 932]) {
  test(`the ${width}px constructor toolbar stays on one row in the schematic and Verilog views`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1021 });
    const { canvas, toolbar, button, search } = await openDesigner(page);
    await expect(button('Библиотека элементов')).toBeVisible();
    await expect(button('Свойства и проблемы')).toBeVisible();
    await expect(button('Отменить (Ctrl+Z)')).toBeVisible();
    await expectOneRow(toolbar);

    await button('Verilog').click();
    await expect(page.getByLabel('Verilog из схемы')).toContainText('module top');
    await expect(button('Вернуться к схеме')).toBeVisible();
    await expect(button('Библиотека элементов')).toBeHidden();
    await expect(button('Показать всю схему (F)')).toBeHidden();
    await expect(button('Рука: двигать полотно')).toBeHidden();
    await expect(search).toBeHidden();
    await expectOneRow(toolbar);

    await button('Вернуться к схеме').click();
    await expect(canvas).toBeVisible();
    await expectOneRow(toolbar);
  });
}

for (const { lang, fields } of [
  {
    lang: 'ru',
    fields: [
      ['Найти элемент по имени', 'Имя'],
      ['Поиск элемента', 'Найти элемент'],
    ],
  },
  {
    lang: 'en',
    fields: [
      ['Find an element by name', 'Name'],
      ['Search for an element', 'Find an element'],
    ],
  },
] as const) {
  test(`the ${lang} schematic and library search prompts fit at 970px and 1366px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 970, height: 768 });
    await seedDesigner(page, lang);
    for (const width of [970, 1366]) {
      await page.setViewportSize({ width, height: 768 });
      for (const [name, placeholder] of fields) {
        const field = page.getByRole('searchbox', { name, exact: true });
        await expect(field).toBeVisible();
        await expect(field).toHaveAttribute('placeholder', placeholder);
        await expect
          .poll(
            async () => {
              return field.evaluate(async (input: HTMLInputElement) => {
                await document.fonts.ready;
                const style = getComputedStyle(input);
                const hint = getComputedStyle(input, '::placeholder');
                const context = document.createElement('canvas').getContext('2d')!;
                context.font = `${hint.fontStyle} ${hint.fontWeight} ${hint.fontSize} ${hint.fontFamily}`;
                const textWidth = context.measureText(input.placeholder).width;
                const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
                return input.clientWidth - padding - textWidth;
              });
            },
            { message: `${name} at ${width}px` },
          )
          .toBeGreaterThanOrEqual(1);
      }
    }
  });
}

test.describe('phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [390, 320]) {
    test(`the ${width}px toolbar has touch targets and keyboard access to secondary tools`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const { canvas, toolbar, button, more, search } = await openDesigner(page);
      await expect(button('Библиотека элементов')).toBeVisible();
      await expect(button('Свойства и проблемы')).toBeVisible();
      await expect(button('Отменить (Ctrl+Z)')).toBeVisible();
      await expect(button('Повторить (Ctrl+Y)')).toBeVisible();
      await expect(button('Verilog')).toBeVisible();
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expectOneRow(toolbar, 44);

      await canvas.focus();
      await page.keyboard.press('Control+f');
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(search).toBeFocused();
      const help = button('Горячие клавиши (?)');
      await help.scrollIntoViewIfNeeded();
      await expect(help).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(more).toBeFocused();

      await more.tap();
      await expect(search).toBeVisible();
      await expect(button('Показать всю схему (F)')).toBeVisible();
      await expect(button('Предпросмотр')).toBeVisible();
      const layoutWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(layoutWidth).toBeLessThanOrEqual(width);
      await button('Примеры').tap();
      const gallery = page.getByRole('dialog', { name: 'Готовые схемы' });
      await expect(gallery).toBeVisible();
      await expect(search).toBeHidden();
      await gallery.getByRole('button', { name: 'Закрыть', exact: true }).tap();
      await expect(gallery).toBeHidden();
      await expectOneRow(toolbar, 44);
    });
  }
});
