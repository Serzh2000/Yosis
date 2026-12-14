import { access, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

// Run with npx tsx scripts/generate-lab-thumbnails.mts after editing the bench models.
const entryPoint = fileURLToPath(new URL('./lab-thumbnail-renderer.ts', import.meta.url));
const destination = new URL('../public/lab-parts/', import.meta.url);
const bundle = await build({
  entryPoints: [entryPoint],
  bundle: true,
  format: 'iife',
  globalName: 'labThumbnails',
  platform: 'browser',
  write: false,
});
const bundledChromium = await access(chromium.executablePath()).then(
  () => true,
  () => false,
);
const browser = await chromium.launch({
  channel: process.env.YOSIS_E2E_CHANNEL || (bundledChromium ? undefined : 'chrome'),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const results = await page.evaluate(() => {
    const render = (
      window as Window & { labThumbnails?: typeof import('./lab-thumbnail-renderer') }
    ).labThumbnails!;
    return render.renderLabThumbnails();
  });
  await mkdir(destination, { recursive: true });
  let size = 0;
  for (const { id, image } of results) {
    const prefix = 'data:image/webp;base64,';
    if (!/^[a-z0-9-]+$/.test(id) || !image.startsWith(prefix))
      throw new Error(`Invalid thumbnail: ${id}`);
    const bytes = Buffer.from(image.slice(prefix.length), 'base64');
    await writeFile(new URL(`${id}.webp`, destination), bytes);
    size += bytes.length;
  }
  console.log(`Rendered ${results.length} lab thumbnails (${Math.round(size / 1024)} KiB).`);
} finally {
  await browser.close();
}
