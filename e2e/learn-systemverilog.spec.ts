import { expect, test, type Page } from '@playwright/test';

// One textbook, two languages of the listings. The switch stands in the header of the reader
// (and in the contents on a narrow screen); the pages keep their addresses, the chapter of what
// SystemVerilog adds appears only in SystemVerilog, and the editor of a practice opens top.sv.

const route = (id: string) => `/learn/verilog/${id}`;

async function useSystemVerilog(page: Page) {
  await page
    .getByRole('group', { name: 'Язык описания схем' })
    .getByRole('button', { name: 'SystemVerilog' })
    .click();
}

test('the switch renames the book and turns the listing into SystemVerilog', async ({ page }) => {
  await page.goto(route('register-edge'));
  await expect(page.getByRole('group', { name: 'Язык описания схем' })).toBeVisible();
  const code = page.locator('.learn-code pre');
  await expect(code).toContainText('always @(posedge clk)');

  await useSystemVerilog(page);
  await expect(page.locator('.learn-book-title')).toContainText('SystemVerilog и плата');
  // The same page, the same address, other words of the listing.
  expect(new URL(page.url()).pathname).toBe(route('register-edge'));
  await expect(code).toContainText('always_ff @(posedge clk)');
  await expect(code).not.toContainText('always @(');
  // Back: the words return, nothing else moves.
  await page
    .getByRole('group', { name: 'Язык описания схем' })
    .getByRole('button', { name: 'Verilog', exact: true })
    .click();
  await expect(code).toContainText('always @(posedge clk)');
});

test('the editor of a practice speaks SystemVerilog after the switch', async ({ page }) => {
  await page.goto(route('ports-practice'));
  await expect(page.locator('.learn-sim .monaco-editor')).toBeVisible();
  const editor = page.locator('.learn-sim .monaco-editor .view-lines');
  await expect(editor).toContainText('output wire');

  await useSystemVerilog(page);
  await expect(editor).toContainText('output logic');
  await expect(editor).not.toContainText('output wire');
  // The draft survives the switch: the words of the editor change, the work stays.
  await editor.click();
  await page.keyboard.press('Control+A');
  await editor.pressSequentially('assign led_n = button;');
  await expect(editor).toContainText('assign led_n = button;');
  await expect(page.locator('.learn-sim')).toContainText('Автосохранено');
  await page
    .getByRole('group', { name: 'Язык описания схем' })
    .getByRole('button', { name: 'Verilog', exact: true })
    .click();
  await expect(editor).toContainText('assign led_n = button;');
});

test('the chapter of what SystemVerilog adds exists only in SystemVerilog', async ({ page }) => {
  // The page about the second language stands in both books.
  await page.goto(route('ref-sv'));
  await expect(page.locator('.learn-book-title')).toContainText('Verilog и плата');
  await expect(page.locator('.lc-page-title')).toContainText('SystemVerilog: второй язык');

  await page.goto(route('fsm-toggle'));
  await useSystemVerilog(page);
  await page.goto(route('ref-sv'));
  await expect(page.locator('.learn-book-title')).toContainText('SystemVerilog и плата');

  // The contents lists the chapter of the additions.
  await page.keyboard.press('Home');
  const contents = page.locator('.learn-contents');
  await expect(contents).toBeVisible();
  await expect(contents.locator('h3', { hasText: 'Ф. Что добавил SystemVerilog' })).toBeVisible();
  const language = contents.getByRole('combobox', { name: 'Язык описания схем' });
  await expect(language).toBeVisible();
  await language.selectOption('verilog');
  await expect(contents.locator('h3', { hasText: 'Ф. Что добавил SystemVerilog' })).toHaveCount(0);
});
