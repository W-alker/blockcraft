import {defineConfig, devices} from '@playwright/test';

const procEnv = (
  globalThis as typeof globalThis & {
    process?: {env?: Record<string, string | undefined>};
  }
).process?.env;
const chromiumExecutablePath = procEnv?.['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'];
const playgroundMode =
  procEnv?.['PLAYWRIGHT_PLAYGROUND_MODE'] === 'zoneless' ? 'zoneless' : 'development';
const playgroundPort = procEnv?.['PLAYWRIGHT_PLAYGROUND_PORT'] || '8081';
const playgroundBaseURL =
  procEnv?.['PLAYWRIGHT_BASE_URL'] || `http://127.0.0.1:${playgroundPort}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: 'line',
  use: {
    baseURL: playgroundBaseURL,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command:
        playgroundPort === '8081'
          ? playgroundMode === 'zoneless'
            ? 'pnpm playground:zoneless'
            : 'pnpm playground'
          : `pnpm exec ng serve playground --configuration ${playgroundMode} --port ${playgroundPort} --host 127.0.0.1`,
      url: playgroundBaseURL,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'HOST=127.0.0.1 PORT=12345 GC=false pnpm exec y-websocket-server',
      url: 'http://127.0.0.1:12345',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(chromiumExecutablePath
          ? {launchOptions: {executablePath: chromiumExecutablePath}}
          : {}),
      },
    },
    {name: 'firefox', use: {...devices['Desktop Firefox']}},
    {name: 'webkit', use: {...devices['Desktop Safari']}},
  ],
});
