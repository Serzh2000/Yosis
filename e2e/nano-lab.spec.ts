import { expect, test } from '@playwright/test';
import type { Project } from '../shared/types';

for (const [board, model, clock, s1, leds] of [
  ['tangnano9k', '9K', 52, 3, [10, 11, 13, 14, 15, 16]],
  ['tangnano4k', '4K', 45, 14, [10]],
  ['tangnano1k', '1K', 47, 13, [9, 11, 10]],
] as const) {
  test(`Tang Nano ${model} in the lab runs a button circuit and restores the bench`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const project: Project = {
      board,
      name: `lab-${model.toLowerCase()}`,
      top: 'top',
      files: [
        {
          name: 'top.v',
          content: 'module top(input wire s1, output wire led_n); assign led_n = s1; endmodule',
        },
        { name: 'board.cst', content: `IO_LOC "s1" ${s1};\nIO_LOC "led_n" ${leds[0]};\n` },
      ],
    };
    await page.addInitScript((value) => {
      if (sessionStorage.getItem('nano-lab')) return;
      sessionStorage.setItem('nano-lab', '1');
      localStorage.setItem('yosis.current.v1', JSON.stringify(value));
    }, project);
    await page.goto('/?tab=virtual&lang=ru');
    const lab = page.locator('.lab-workspace');
    const key = lab.getByRole('button', { name: 'S1', exact: true });
    await expect(key).toBeEnabled({ timeout: 60000 });
    const panel = lab.getByRole('region', { name: `Tang Nano ${model}`, exact: true });
    await expect(panel).toContainText(`27 МГц · вывод ${clock}`);
    await expect(lab).toContainText(`Такта на выводе ${clock} нет`);
    const meters = panel.getByRole('meter');
    await expect(meters).toHaveCount(leds.length);
    for (const [i, pin] of leds.entries()) {
      const name = model === '1K' ? 'RGB'[i] : 'LED' + i;
      await expect(meters.nth(i)).toHaveAccessibleName(`${name} · вывод ${pin}`);
      await expect(meters.nth(i)).toHaveAttribute('aria-valuenow', '0');
    }
    const terminal = lab.locator('.lab-board-uart');
    if (model === '9K') {
      await terminal.locator('summary').click();
      await expect(terminal).toContainText('17 (TX схемы) и 18 (RX схемы)');
      await terminal.locator('summary').click();
    } else await expect(terminal).toHaveCount(0);
    const scene = lab.locator('canvas').first();
    await expect(scene).toBeVisible();
    const bounds = await scene.boundingBox();
    if (!bounds) throw new Error('Missing 3D bench');
    await page.mouse.move(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.3);
    await page.mouse.wheel(0, -520);
    await expect(lab.locator('.bench-pin-labels.has-labels')).toBeVisible();
    await expect(lab.locator('.bench-hint')).toBeHidden();
    await key.hover();
    await page.mouse.down();
    try {
      await expect(meters.first()).toHaveAttribute('aria-valuenow', '100');
      await page.screenshot({ path: testInfo.outputPath(`nano-${model}.png`) });
    } finally {
      await page.mouse.up();
    }
    await expect(meters.first()).toHaveAttribute('aria-valuenow', '0');
    await lab.getByRole('button', { name: 'Добавить деталь: Светодиод', exact: true }).click();
    await expect(lab.locator('.lab-side h3').first()).toContainText('Светодиод');
    const savedBench = () =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const id = new URL(location.href).searchParams.get('project')!;
            const open = indexedDB.open('yosis.projects.v2');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const read = db.transaction('benches').objectStore('benches').get(id);
              read.onerror = () => reject(read.error);
              read.onsuccess = () => {
                db.close();
                const layout = read.result?.layout;
                resolve([layout?.board, layout?.parts.map(({ def }: { def: string }) => def)]);
              };
            };
          }),
      );
    await expect.poll(savedBench).toEqual([board, ['breadboard', 'led']]);
    await page.reload();
    await expect(key).toBeEnabled({ timeout: 60000 });
    await expect(panel).toBeVisible();
    await expect.poll(savedBench).toEqual([board, ['breadboard', 'led']]);
    expect(errors).toEqual([]);
  });
}
