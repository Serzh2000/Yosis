import { defineConfig } from '@playwright/test';

// На Windows часть портов занята системой (EACCES): порт можно сменить, YOSIS_E2E_PORT=3112.
const port = process.env.YOSIS_E2E_PORT ?? '3012';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    channel: process.env.YOSIS_E2E_CHANNEL,
    // Тесты написаны по русскому интерфейсу; без этого язык выбирается по браузеру (en-US).
    locale: 'ru-RU',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `"${process.execPath}" scripts/start.mjs`,
    url: `http://127.0.0.1:${port}/api/health`,
    env: { YOSIS_API_PORT: port },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
