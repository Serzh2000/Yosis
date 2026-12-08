import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { AccountStore, createAccountsRouter } from '../server/accounts';
import { books } from '../src/learn/content/books';

const teacherLogin = 'teacher.e2e';
const teacherPassword = 'teacher-e2e-pass';
const learnerLogin = 'learner.e2e';
const learnerPassword = 'learner-e2e-pass';
const learnerName = 'Анна Светлова';

async function routeAccounts(context: BrowserContext, origin: string) {
  await context.route(/\/api\/(?:auth|learn-progress|teacher)(?:\/|$)/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const response = await route.fetch({ url: origin + path });
    await route.fulfill({ response });
  });
}

function authDialog(page: Page) {
  return page.getByRole('dialog').filter({ has: page.getByLabel('Логин', { exact: true }) });
}

test('teacher follows real learner progress, shares a student link and confirms password reset', async ({
  browser,
  context: learnerContext,
  page: learner,
}) => {
  const store = new AccountStore(null);
  await store.createUser('teacher', 'Учитель', teacherLogin, teacherPassword);
  const otherClass = await store.createClass('8Б');
  await store.createUser('student', 'Ученик другого класса', 'other.e2e', learnerPassword, {
    classId: otherClass.id,
  });
  const app = express();
  app.use('/api', createAccountsRouter(store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const apiOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const teacherContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: 'ru-RU',
    viewport: { width: 1366, height: 900 },
  });

  try {
    await routeAccounts(learnerContext, apiOrigin);
    await routeAccounts(teacherContext, apiOrigin);
    await learner.goto('/learn/cabinet');
    await learner.getByRole('button', { name: 'Войти или создать аккаунт', exact: true }).click();
    const registration = authDialog(learner);
    await registration.getByRole('tab', { name: 'Создать аккаунт' }).click();
    await registration.getByLabel('Логин', { exact: true }).fill(learnerLogin);
    await registration.getByLabel('Имя на экране', { exact: true }).fill(learnerName);
    await registration.getByLabel('Пароль', { exact: true }).fill(learnerPassword);
    await registration.getByLabel('Пароль ещё раз', { exact: true }).fill(learnerPassword);
    await registration.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
    await expect(learner.getByRole('heading', { name: 'Прогресс по книгам' })).toBeVisible();

    await learner.goto('/learn/verilog/not-practice');
    const editor = learner.getByRole('textbox', { name: 'Editor content', exact: true });
    await editor.press('Control+a');
    await learner.keyboard.insertText('module top(input a, output y); assign y = ~a; endmodule');
    await expect(learner.locator('.learn-sim-editor .view-lines')).toContainText(/~a/);
    await learner.getByRole('button', { name: 'Проверить', exact: true }).click();
    await expect(learner.locator('.lc-body')).toHaveAttribute('data-done', 'true', {
      timeout: 45_000,
    });
    await expect
      .poll(() => store.findByLogin(learnerLogin)?.books.verilog?.done['not-practice']?.by)
      .toBe('student');
    await expect
      .poll(() => store.findByLogin(learnerLogin)?.attempts.some((attempt) => attempt.solved))
      .toBe(true);

    const teacher = await teacherContext.newPage();
    await teacher.goto('/learn/teacher');
    await teacher.getByRole('button', { name: /^Войти/ }).click();
    const login = authDialog(teacher);
    await login.getByLabel('Логин', { exact: true }).fill(teacherLogin);
    await login.getByLabel('Пароль', { exact: true }).fill(teacherPassword);
    await login.getByRole('button', { name: 'Войти', exact: true }).click();

    const roster = teacher.getByRole('region', { name: 'Ученики и уроки', exact: true });
    const student = roster.getByRole('link', { name: learnerName, exact: true });
    await expect(roster).toBeVisible();
    await roster.getByRole('combobox', { name: 'Класс', exact: true }).selectOption('none');
    await expect(roster.getByRole('button', { name: 'Все ученики 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await roster.getByRole('button', { name: 'Активны за сутки 1' }).click();
    await expect(roster.getByRole('link', { name: 'Ученик другого класса' })).toHaveCount(0);

    const chapter = books
      .find((book) => book.id === 'verilog')!
      .chapters.find((item) => item.id === 'logic')!;
    await roster.getByLabel('Глава').selectOption(chapter.id);
    await expect(roster.locator('th.lesson')).toHaveCount(chapter.lessons.length);
    await expect(student).toHaveAttribute('href', /\/learn\/teacher\?student=/);
    await student.click();

    const title = teacher.getByRole('heading', { name: learnerName, exact: true });
    await expect(title).toBeVisible();
    const studentUrl = teacher.url();
    await teacher.goBack();
    await expect(student).toBeVisible();
    await expect(roster.getByLabel('Глава')).toHaveValue(chapter.id);
    await expect(roster.getByRole('button', { name: 'Активны за сутки 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await teacher.goForward();
    await expect(title).toBeVisible();
    await teacher.reload();
    await expect(teacher).toHaveURL(studentUrl);
    await expect(title).toBeVisible();

    const checks = teacher.getByRole('region', { name: 'Проверки заданий', exact: true });
    await expect(checks).toContainText('Логический инвертор');
    await expect(checks).toContainText('2 из 2 проверок прошли');
    const settings = teacher.getByText('Настройки ученика', { exact: true });
    await expect(
      teacher.getByRole('button', { name: 'Сбросить пароль', exact: true }),
    ).toBeHidden();
    await settings.click();
    await teacher.getByRole('button', { name: 'Сбросить пароль', exact: true }).click();
    const confirmation = teacher.getByRole('dialog', { name: 'Сбросить пароль', exact: true });
    await expect(confirmation.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Отмена', exact: true }).click();
    expect(store.findByLogin(learnerLogin)?.mustChangePassword).toBeFalsy();
    await teacher.getByRole('button', { name: 'Сбросить пароль', exact: true }).click();
    await confirmation.getByRole('button', { name: 'Выдать новый пароль', exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(teacher.getByRole('heading', { name: 'Логины и временные пароли' })).toBeVisible();
    expect(store.findByLogin(learnerLogin)?.mustChangePassword).toBe(true);
  } finally {
    await teacherContext.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
