import { expect, test, type Page } from '@playwright/test';
import type { BuildRequest, Project } from '../shared/types';

async function openProject(page: Page, project: Project, tab = 'code') {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('top-module-test-seeded')) return;
    sessionStorage.setItem('top-module-test-seeded', 'true');
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto(`/?tab=${tab}`);
  await expect(page).toHaveURL(/[?&]project=[0-9a-f-]{36}/);
  await expect(page.getByRole('dialog', { name: 'Проекты', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Синтезировать', exact: true })).toBeEnabled();
}

function trackBuildRequests(page: Page) {
  const requests: BuildRequest[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/builds') {
      requests.push(request.postDataJSON() as BuildRequest);
    }
  });
  return requests;
}

test('choosing a top module resumes real synthesis and persists with the same source files', async ({
  page,
}) => {
  const project: Project = {
    name: 'new-top-module',
    top: 'top',
    board: 'tangnano20k',
    files: [
      {
        name: 'src/main.sv',
        content: [
          '// module top; endmodule',
          'module main(input clk, output led);',
          '  invert gate (.in(clk), .out(led));',
          'endmodule',
        ].join('\n'),
      },
      {
        name: 'src/invert.v',
        content: 'module invert(input in, output out); assign out = ~in; endmodule',
      },
      { name: 'board.cst', content: 'IO_LOC "clk" 4;\nIO_LOC "led" 15; // status LED' },
    ],
  };
  const requests = trackBuildRequests(page);
  await openProject(page, project);
  const synthesize = page.getByRole('button', { name: 'Синтезировать', exact: true });
  const chooser = page.getByRole('dialog', { name: 'Выберите верхний модуль', exact: true });
  const main = chooser.getByRole('radio', { name: 'main', exact: true });
  const invert = chooser.getByRole('radio', { name: 'invert', exact: true });

  await page.keyboard.press('Control+Enter');
  await expect(chooser).toBeVisible();
  await expect(chooser.getByText('Модуль «top» не найден в проекте.')).toBeVisible();
  await expect(chooser.getByRole('radio')).toHaveCount(2);
  await expect(chooser.getByText('src/main.sv:2', { exact: true })).toBeVisible();
  await expect(main).toBeChecked();
  await expect(invert).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(chooser).toBeHidden();
  expect(requests).toHaveLength(0);

  await synthesize.click();
  await main.check();
  await chooser.getByRole('button', { name: 'Выбрать и синтезировать', exact: true }).click();
  const updatedProject = expect.objectContaining({ ...project, top: 'main' });
  await expect.poll(() => requests).toEqual([{ project: updatedProject }]);
  await expect(chooser).toBeHidden();
  const readyResult = page.getByRole('tab', { name: /^RTL · Готово/ });
  await expect(readyResult).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('Изменения сохранены в браузере', { exact: true })).toBeVisible();

  await page.reload();
  await expect(readyResult).toBeVisible();
  await synthesize.click();
  await expect
    .poll(() => requests)
    .toEqual([{ project: updatedProject }, { project: updatedProject }]);
  await expect(chooser).toBeHidden();
  await expect(readyResult).toBeVisible({ timeout: 90_000 });
});

test('a project with no module declaration offers to open the source before synthesis', async ({
  page,
}) => {
  const requests = trackBuildRequests(page);
  await openProject(
    page,
    {
      name: 'missing-module',
      top: 'top',
      board: 'tangnano20k',
      files: [{ name: 'top.v', content: '// module top; endmodule\n' }],
    },
    'constraints',
  );

  await page.getByRole('button', { name: 'Синтезировать', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Выберите верхний модуль', exact: true });
  await expect(chooser).toBeVisible();
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await expect(
    chooser.getByText('Добавьте объявление module … endmodule в файл .v или .sv.'),
  ).toBeVisible();
  await chooser.getByRole('button', { name: 'Открыть код', exact: true }).click();
  await expect(chooser).toBeHidden();
  await expect(page.getByRole('tab', { name: /^Код/ })).toHaveAttribute('aria-selected', 'true');
  expect(requests).toHaveLength(0);
});
