import {existsSync, readdirSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from '@playwright/test';
import {playwright} from '@vitest/browser-playwright';
import {defineConfig} from 'vitest/config';

function resolveCachedChromiumExecutable(): string | undefined {
  const envPath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'];
  if (envPath && existsSync(envPath)) {
    return envPath;
  }

  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return undefined;
    }
  } catch {
    // Fall back to cached Playwright Chromium or system Chrome below.
  }

  const cacheDir =
    process.env['PLAYWRIGHT_BROWSERS_PATH'] && process.env['PLAYWRIGHT_BROWSERS_PATH'] !== '0'
      ? process.env['PLAYWRIGHT_BROWSERS_PATH']
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
        : process.platform === 'win32'
          ? path.join(process.env['LOCALAPPDATA'] || path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
          : path.join(os.homedir(), '.cache', 'ms-playwright');

  if (existsSync(cacheDir)) {
    const shellDirs = readdirSync(cacheDir)
      .filter(name => /^chromium_headless_shell-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    const shellCandidates =
      process.platform === 'darwin'
        ? [
            path.join('chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
            path.join('chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
            path.join('chrome-mac', 'headless_shell'),
          ]
        : process.platform === 'win32'
          ? [
              path.join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
              path.join('chrome-win', 'headless_shell.exe'),
            ]
          : [
              path.join('chrome-headless-shell-linux64', 'chrome-headless-shell'),
              path.join('chrome-linux', 'headless_shell'),
            ];
    for (const dir of shellDirs) {
      for (const rel of shellCandidates) {
        const candidate = path.join(cacheDir, dir, rel);
        if (existsSync(candidate)) return candidate;
      }
    }

    const chromiumDirs = readdirSync(cacheDir)
      .filter(name => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    const chromiumCandidates =
      process.platform === 'darwin'
        ? [
            path.join('chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            path.join('chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            path.join('chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            path.join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
          ]
        : process.platform === 'win32'
          ? [path.join('chrome-win', 'chrome.exe'), path.join('chrome-win64', 'chrome.exe')]
          : [path.join('chrome-linux', 'chrome'), path.join('chrome-linux64', 'chrome')];
    for (const dir of chromiumDirs) {
      for (const rel of chromiumCandidates) {
        const candidate = path.join(cacheDir, dir, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }

  const systemCandidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : process.platform === 'win32'
        ? [
            process.env['LOCALAPPDATA'] && path.join(process.env['LOCALAPPDATA'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
            process.env['PROGRAMFILES'] && path.join(process.env['PROGRAMFILES'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
          ].filter((item): item is string => Boolean(item))
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ];
  return systemCandidates.find(candidate => existsSync(candidate));
}

const executablePath = resolveCachedChromiumExecutable();

export default defineConfig({
  test: {
    restoreMocks: true,
    testTimeout: 15000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(
        executablePath ? {launchOptions: {executablePath}} : undefined,
      ),
      instances: [{browser: 'chromium'}],
      viewport: {width: 1280, height: 800},
    },
  },
});
