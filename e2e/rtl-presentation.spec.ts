import { expect, test } from '@playwright/test';
import type { Project } from '../shared/types';

test('RTL presentation fills the viewport and keeps the selected gate after exit', async ({
  page,
}) => {
  const project: Project = {
    name: 'rtl-presentation',
    top: 'top',
    board: 'tangnano20k',
    files: [
      { name: 'top.v', content: 'module top(input a, b, output y); assign y = a & b; endmodule' },
    ],
  };
  await page.addInitScript((value) => {
    localStorage.setItem('yosis.current.v1', JSON.stringify(value));
  }, project);
  await page.goto('/?tab=rtl');
  await page.getByRole('button', { name: 'Синтезировать проект', exact: true }).click();
  const canvas = page.getByRole('group', { name: 'Схема модуля top', exact: true });
  await expect(canvas).toBeVisible({ timeout: 90_000 });
  const gate = canvas.getByRole('button');
  await gate.press('Enter');
  await expect(gate).toHaveClass(/is-selected/);

  const enter = page.getByRole('button', { name: 'На весь экран', exact: true });
  const leave = page.getByRole('button', { name: 'Выйти из полноэкранного режима', exact: true });
  const fillsViewport = () =>
    canvas.evaluate((svg) => {
      const { width, height } = svg.getBoundingClientRect();
      return Math.round(width) === window.innerWidth && Math.round(height) === window.innerHeight;
    });
  const nativeFullscreen = () => page.evaluate(() => !!document.fullscreenElement);

  const drawing = canvas.locator(':scope > g');
  const zoomOut = page.getByRole('button', { name: 'Уменьшить', exact: true });
  const scale = page.locator('.schematic-scale');
  await zoomOut.click();
  const editorView = await drawing.getAttribute('transform');
  const editorScale = await scale.innerText();
  await enter.click();
  await expect.poll(nativeFullscreen).toBe(true);
  await expect.poll(fillsViewport).toBe(true);
  await expect(scale).not.toHaveText(editorScale);
  await expect(leave).toBeFocused();
  await expect(gate).toHaveClass(/is-selected/);
  await zoomOut.click();
  await leave.click();
  await expect.poll(nativeFullscreen).toBe(false);
  await expect.poll(fillsViewport).toBe(false);
  await expect(drawing).toHaveAttribute('transform', editorView!);
  await expect(enter).toBeFocused();
  await expect(gate).toHaveClass(/is-selected/);

  // The browser can also end fullscreen independently of the toolbar.
  await enter.click();
  await expect.poll(nativeFullscreen).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await expect(enter).toBeVisible();
  await expect.poll(fillsViewport).toBe(false);

  // An embedding page can deny the Fullscreen API even after a real click.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = async () => {
      throw new DOMException('Fullscreen denied', 'NotAllowedError');
    };
  });
  await enter.click();
  await expect(leave).toBeVisible();
  await expect.poll(fillsViewport).toBe(true);
  expect(await nativeFullscreen()).toBe(false);
  await page.keyboard.press('Escape');
  await expect(enter).toBeVisible();
  await expect.poll(fillsViewport).toBe(false);
  await expect(gate).toHaveClass(/is-selected/);
});
