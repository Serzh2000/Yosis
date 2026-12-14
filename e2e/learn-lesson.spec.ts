import { expect, test, type Page } from '@playwright/test';
import { verilogSpecs } from '../src/learn/content/authored';

const lesson = (id: string) => {
  const spec = verilogSpecs.find((item) => item.id === id);
  if (!spec) throw new Error(`no lesson ${id}`);
  return spec;
};

/** Replaces what stands in the editor of a practice with other code. */
async function write(page: Page, code: string) {
  const editor = page.locator('.learn-sim .monaco-editor .view-lines').first();
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(code);
}

/** Answers the quiz of a lesson as it should be answered. */
async function answer(page: Page, id: string) {
  await page.goto(`/learn/verilog/${id}-quiz`);
  const quiz = page.locator('.learn-quiz');
  await quiz.getByRole('radio').nth(lesson(id).quiz!.answer).click();
  await expect(quiz).toHaveAttribute('data-state', 'solved');
}

/** Runs a practice with the reference solution and waits until every case has passed. */
async function solve(page: Page, id: string) {
  await page.goto(`/learn/verilog/${id}-practice`);
  await expect(page.locator('.learn-sim .monaco-editor')).toBeVisible();
  await write(page, lesson(id).practice.solution);
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(page.locator('.lc-task-line.passed')).toBeVisible({ timeout: 90_000 });
}

test('a wrong answer gets a clue, not the solution, and the theory is one click away', async ({
  page,
}) => {
  await page.goto('/learn/verilog/latch-fix-quiz');
  const quiz = page.locator('.learn-quiz');
  const options = quiz.getByRole('radio');
  await expect(options).toHaveCount(3);

  await options.nth(0).click();
  await expect(quiz).toHaveAttribute('data-state', 'paused');
  const note = quiz.locator('.learn-quiz-note.wrong');
  await expect(note).toContainText('Пока не то.');
  await expect(note).toContainText('Ноль нигде не записан');
  // The right answer is not given away by its look, and every option is closed for a while.
  await expect(quiz.locator('.learn-option.right')).toHaveCount(0);
  await expect(options.nth(0)).toBeDisabled();
  await expect(options.nth(1)).toBeDisabled();
  await expect(note.getByRole('status')).toContainText('Ответить снова можно через');

  await note.getByRole('button', { name: 'Перечитать теорию' }).click();
  await expect(page).toHaveURL(/\/learn\/verilog\/latch-fix-t1$/);

  // The miss is remembered; only the missed option stays closed.
  await page.goto('/learn/verilog/latch-fix-quiz');
  await expect(quiz.locator('.learn-option.wrong')).toHaveCount(1);
  await expect(options.nth(1)).toBeEnabled({ timeout: 20_000 });
  await expect(options.nth(0)).toBeDisabled();
  await options.nth(1).click();
  await expect(quiz).toHaveAttribute('data-state', 'solved');
  await expect(quiz.locator('.learn-quiz-note.right')).toContainText('Верно.');
  await expect(quiz.locator('.learn-option.right')).toHaveText(/Сохранит прежнее значение/);
});

test('quiz arrows move between options while Enter submits the focused answer', async ({
  page,
}) => {
  await page.goto('/learn/verilog/latch-fix-quiz');
  const quiz = page.locator('.learn-quiz');
  const options = quiz.getByRole('radio');
  await options.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(options.nth(1)).toBeFocused();
  await expect(quiz).toHaveAttribute('data-state', 'open');
  await expect(page).toHaveURL(/\/learn\/verilog\/latch-fix-quiz$/);
  await page.keyboard.press('Enter');
  await expect(quiz).toHaveAttribute('data-state', 'solved');
});

test('the worked answer opens only after the practice is done', async ({ page }) => {
  await page.goto('/learn/verilog/latch-fix-review');
  const listing = page.locator('.learn-code');
  await expect(listing.getByRole('note')).toContainText(
    'Разбор откроется, когда задание будет выполнено.',
  );
  await expect(listing.locator('pre')).toHaveCount(0);

  await solve(page, 'latch-fix');
  await expect(page.locator('.lc-task-line.passed')).toContainText('Все проверки прошли: 8 из 8');

  await page.goto('/learn/verilog/latch-fix-review');
  await expect(listing.locator('pre')).toContainText("y = 1'b0");
  await expect(listing.getByRole('note')).toHaveCount(0);
  // The draft of the practice is replaced by the listing after a question.
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'В редактор', exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/verilog\/latch-fix-practice$/);
  await expect(page.locator('.learn-sim .learn-ok')).toContainText('Задание уже выполнено');
  await expect(page.locator('.learn-sim .view-lines')).toContainText('always @(*)');
});

test('a finished chapter brings its achievement, and the contents list it', async ({ page }) => {
  test.setTimeout(240_000);
  for (const id of ['lut-table', 'latch-fix', 'output-register']) {
    await answer(page, id);
    await solve(page, id);
  }
  const award = page.locator('.learn-award');
  await expect(award).toContainText('Достижение');
  await expect(award).toContainText('Глава пройдена: О. Внутри ПЛИС');

  await page.getByRole('button', { name: 'Оглавление', exact: true }).click();
  const contents = page.getByRole('dialog', { name: 'Оглавление', exact: true });
  const awards = contents.locator('.learn-contents-awards');
  await expect(awards).toContainText('Глава пройдена: О. Внутри ПЛИС');
  await expect(awards).toContainText('Первая программа');
});
