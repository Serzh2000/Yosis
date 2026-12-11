// Prepare real Yosys inputs with `node --import tsx scripts/rtl-visual-inputs.ts` first.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { isExpandableModule } from '../src/lib/netlist';
import type { YosysNetlist } from '../shared/types';
import type { inspectSchematic } from '../e2e/rtl-geometry';

type Input = { rtl: YosysNetlist; top: string };
declare global {
  interface Window {
    drawModule: (value: Input) => void;
    inspectSchematic: typeof inspectSchematic;
  }
}

const inputs = path.resolve('playwright-output/rtl-inputs');
const output = path.resolve(process.env.RTL_OUTPUT || 'playwright-output/rtl-layout');
const pattern = new RegExp(process.argv[2] || '.*');
const files = (await readdir(inputs)).filter(
  (name) => name.endsWith('.json') && pattern.test(name),
);
if (!files.length) throw new Error('No matching RTL inputs');
await mkdir(output, { recursive: true });
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null, hmr: false },
  logLevel: 'error',
});
const results = [];
try {
  await server.listen();
  const browser = await chromium.launch({ channel: process.env.YOSIS_E2E_CHANNEL });
  try {
    const page = await browser.newPage({
      viewport: process.env.RTL_PRESENT
        ? { width: 1920, height: 1200 }
        : { width: 1440, height: 900 },
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const url = new URL('/tests/fixtures/rtl-view.html', server.resolvedUrls!.local[0]);
    url.searchParams.set('lang', process.env.RTL_LANG || 'ru');
    url.searchParams.set('theme', process.env.RTL_THEME || 'light');
    // A cold Vite cache may need to optimise ELK while the synthesis tests run.
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.waitForFunction(() => typeof window.drawModule === 'function');
    for (const file of files) {
      const base = path.basename(file, '.json');
      const { rtl, top: entry }: Input = JSON.parse(
        await readFile(path.join(inputs, file), 'utf8'),
      );
      const modules = [
        entry,
        ...Object.keys(rtl.modules).filter(
          (key) => key !== entry && isExpandableModule(rtl.modules[key]),
        ),
      ];
      for (const [index, top] of modules.entries()) {
        const name = index ? `${base}--module-${index}` : base;
        await page.evaluate((value) => window.drawModule(value), { rtl, top });
        await page.locator('.schematic-canvas, .schematic-error').waitFor();
        const error = await page.locator('.schematic-error').allTextContents();
        if (!error.length && process.env.RTL_PRESENT) {
          await page.locator('.schematic-presentation').click();
          await page.locator('.is-presenting').waitFor();
          await page.mouse.move(0, 0);
        }
        const result = error.length
          ? { labels: 0, wires: 0, issues: error }
          : await page.evaluate(() => window.inspectSchematic());
        await page.screenshot({ path: path.join(output, name + '.png') });
        result.issues.push(...pageErrors.splice(0));
        if (result.issues.length)
          console.error(name, result.issues.length, result.issues.slice(0, 3));
        results.push({ name, top, ...result });
        if (results.length % 25 === 0) console.log(`${results.length} modules`);
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
await writeFile(path.join(output, 'report.json'), JSON.stringify(results, null, 2));
const failed = results.filter(({ issues }) => issues.length);
console.log(`${results.length} drawings, ${failed.length} with issues. ${output}`);
if (failed.length) process.exitCode = 1;
