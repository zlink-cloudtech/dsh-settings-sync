/**
 * Playwright fixtures for the UI layer.
 *
 * `dsh` is worker-scoped: one isolated DSH home with this checkout installed as
 * a linked bundle, one booted Web instance, shared by every spec in the worker
 * and torn down after it. `shell` and `settingsSync` are per-test page objects
 * on a fresh, authenticated page.
 *
 * Specs import `test` and `expect` from here, never from `@playwright/test`
 * directly, so every spec gets the same isolation and the same page objects.
 */
import { test as base, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { bootHost, bootUrl, findDsh, freePort, installBundle, logTail, stopHost } from '../dsh.js'
import { cleanupRoot, makeRoot } from '../paths.js'
import { SettingsSyncPage } from './pages/settings-sync.js'
import { ShellPage } from './pages/shell.js'

const REPO = path.join(import.meta.dirname, '..', '..', '..')
const KEEP = process.env.DSH_E2E_KEEP === '1'

export const test = base.extend({
  dsh: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructuring first argument.
    async ({}, use, workerInfo) => {
      if (!findDsh()) {
        throw new Error('pnpm test:ui needs a working `dsh` on PATH, or DSH_BIN pointing at one')
      }
      const root = await makeRoot(`ui-w${workerInfo.workerIndex}`)
      const home = path.join(root, 'home')
      await mkdir(home, { recursive: true })
      installBundle(home, REPO)
      const port = await freePort()
      const logPath = path.join(root, 'host.log')
      const host = await bootHost({ home, port, logPath })
      const loginUrl = bootUrl(logPath)
      if (!loginUrl) throw new Error(`the instance printed no login URL\n${logTail(logPath)}`)
      try {
        await use({ ...host, root, loginUrl })
      } finally {
        if (KEEP) {
          process.stdout.write(`kept UI instance: ${loginUrl}\nlab: ${root}\n`)
        } else {
          await stopHost(host)
          await cleanupRoot(root)
        }
      }
    },
    { scope: 'worker', timeout: 300_000 },
  ],

  shell: async ({ page, dsh }, use) => {
    const shell = new ShellPage(page, dsh)
    await shell.open()
    await use(shell)
  },

  settingsSync: async ({ shell }, use) => {
    await use(new SettingsSyncPage(shell.page))
  },
})

export { expect }
