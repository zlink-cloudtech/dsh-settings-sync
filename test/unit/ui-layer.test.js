/**
 * Static contract of the Playwright UI layer (`test/ui/`, `test/support/ui/`).
 *
 * The rules in `test/AGENTS.md` (§UI 自动化) are checked here so a spec that
 * bypasses the shared fixtures, sleeps, or reaches into CSS classes fails in
 * `pnpm test` even on machines that never run `pnpm test:ui`.
 */
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..', '..')

async function filesUnder(dir, suffix) {
  const entries = await readdir(path.join(root, dir), { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
}

const specs = await filesUnder('test/ui', '.ui.js')
const uiSupport = await filesUnder('test/support/ui', '.js')

test('the UI layer has at least one spec and the config points at it', async () => {
  assert.ok(specs.length > 0, 'pnpm test:ui must find a spec in test/ui/')
  const config = await readFile(path.join(root, 'playwright.config.js'), 'utf8')
  assert.match(config, /testDir: 'test\/ui'/, 'Playwright looks for specs in test/ui/')
  assert.match(config, /testMatch: '\*\*\/\*\.ui\.js'/, 'UI specs end in .ui.js')
  assert.match(config, /forbidOnly: true/, 'a committed test.only fails the UI run')
})

test('every UI spec takes test and expect from the shared fixtures', async () => {
  for (const file of specs) {
    const source = await readFile(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /from '@playwright\/test'/, `${file} must import from test/support/ui/fixtures.js, not @playwright/test`)
    assert.match(source, /from '\.\.\/support\/ui\/fixtures\.js'/, `${file} uses the shared fixtures`)
  }
})

test('UI specs and page objects never sleep or select by CSS class', async () => {
  for (const file of [...specs, ...uiSupport]) {
    const source = await readFile(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /waitForTimeout\(/, `${file} waits on state, not on a fixed delay`)
    assert.doesNotMatch(source, /\.only\(/, `${file} has no focused test`)
    assert.doesNotMatch(source, /locator\(['"`][^'"`]*\.[A-Za-z_][\w-]*/, `${file} does not select by CSS class`)
  }
})

test('UI specs use page objects instead of raw page locators', async () => {
  for (const file of specs) {
    const source = await readFile(path.join(root, file), 'utf8')
    assert.doesNotMatch(source, /\bpage\.(locator|getBy\w+)\(/, `${file} reaches the page through a page object in test/support/ui/pages/`)
  }
})
