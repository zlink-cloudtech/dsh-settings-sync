import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  defaultConfig,
  exists,
  INSTALL_MANAGED_FILES,
  listDir,
  SYNCED_FILES,
} from '../../lib/engine.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'

test('the synced allowlist is the four profile configuration files', () => {
  assert.deepEqual(SYNCED_FILES, [
    'package.json',
    'cordis.patch.yml',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
  ])
  assert.equal(new Set(SYNCED_FILES).size, SYNCED_FILES.length, 'no file is listed twice')
  assert.equal(SYNCED_FILES.every((file) => !file.includes('/')), true, 'entries are profile-relative names')
})

test('install-managed files are a subset of the synced allowlist', () => {
  for (const file of INSTALL_MANAGED_FILES) {
    assert.ok(SYNCED_FILES.includes(file), `${file} is also a synced file`)
  }
  assert.deepEqual(INSTALL_MANAGED_FILES, ['pnpm-lock.yaml'], 'only the generated lockfile is install-managed')
})

test('the default configuration is stable and returned fresh each time', () => {
  const first = defaultConfig()
  assert.deepEqual(first, {
    repoUrl: '',
    branch: 'main',
    autoPush: false,
    autoPull: true,
    debounceMs: 5000,
    dataPaths: ['storages/workspace.json'],
  })

  first.branch = 'mutated'
  assert.equal(defaultConfig().branch, 'main', 'a caller cannot poison the defaults')
  assert.notEqual(defaultConfig(), defaultConfig(), 'each engine gets its own object')
})

test('listDir returns sorted file names and ignores directories and noise', async (t) => {
  const root = await makeRoot('listdir')
  t.after(() => cleanupRoot(root, t))
  await mkdir(path.join(root, 'nested'), { recursive: true })
  for (const file of ['b.yml', 'a.json', 'c.txt']) await writeFile(path.join(root, file), '', 'utf8')

  assert.deepEqual(await listDir(root), ['a.json', 'b.yml', 'c.txt'])
  assert.deepEqual(await listDir(path.join(root, 'missing')), [], 'a missing directory reads as empty')
})

test('exists distinguishes a file, a directory, and a missing path', async (t) => {
  const root = await makeRoot('exists')
  t.after(() => cleanupRoot(root, t))
  const file = path.join(root, 'file')
  await writeFile(file, 'x', 'utf8')
  await mkdir(path.join(root, 'dir'), { recursive: true })

  assert.equal(await exists(file), true)
  assert.equal(await exists(path.join(root, 'dir')), true)
  assert.equal(await exists(path.join(root, 'nope')), false)
})

test('the engine has no import of a DSH package', async () => {
  const source = await readFile(path.join(import.meta.dirname, '..', '..', 'lib', 'engine.js'), 'utf8')
  assert.doesNotMatch(source, /from\s+['"]@deepseek-ai\//, 'the engine stays runnable without a profile')
  assert.doesNotMatch(source, /from\s+['"]\.\.?\/(index|client)\.js['"]/, 'the engine never depends on a half of the bundle')
})
