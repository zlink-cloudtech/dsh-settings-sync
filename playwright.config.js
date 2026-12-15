/**
 * Playwright configuration for the UI layer (`pnpm test:ui`).
 *
 * The UI layer drives the real settings page of a real, isolated DSH Web
 * instance in a browser. Specs live in `test/ui/` and end in `.ui.js`; the
 * fixtures and page objects they use live in `test/support/ui/`. The rules
 * for writing them are in `test/AGENTS.md` (§UI 自动化).
 */
import { defineConfig, devices } from '@playwright/test'

// A Chrome or Edge already installed on the machine can stand in for the
// Playwright-managed Chromium (`pnpm exec playwright install chromium`).
const channel = process.env.UI_BROWSER_CHANNEL || undefined

export default defineConfig({
  testDir: 'test/ui',
  testMatch: '**/*.ui.js',
  outputDir: 'test-results/ui',
  // Each worker boots its own DSH instance; one worker keeps the run cheap
  // and deterministic until the suite is large enough to need more.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: 'test-results/ui-report', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    channel,
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
})
