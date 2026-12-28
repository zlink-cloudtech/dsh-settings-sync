import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  autoUploadIntervalMs,
  defaultConfig,
  exists,
  INSTALL_MANAGED_FILES,
  listDir,
  normalizeUploadInterval,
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
    backend: 'git',
    repoUrl: '',
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: '',
    branch: 'main',
    autoPush: false,
    autoPull: true,
    uploadIntervalValue: 1,
    uploadIntervalUnit: 'hour',
    dataPaths: ['storages/workspace.json'],
    archiveDir: '',
  })

  first.branch = 'mutated'
  assert.equal(defaultConfig().branch, 'main', 'a caller cannot poison the defaults')
  assert.notEqual(defaultConfig(), defaultConfig(), 'each engine gets its own object')
})

test('the upload interval converts hours and days and stays inside its range', () => {
  assert.equal(
    autoUploadIntervalMs({ uploadIntervalValue: 6, uploadIntervalUnit: 'hour' }),
    6 * 3_600_000,
    'six hours is six hours',
  )
  assert.equal(
    autoUploadIntervalMs({ uploadIntervalValue: 2, uploadIntervalUnit: 'day' }),
    2 * 86_400_000,
    'two days is two days',
  )
  assert.equal(autoUploadIntervalMs({}), 3_600_000, 'an absent schedule means the shortest interval')
  assert.equal(autoUploadIntervalMs({ uploadIntervalValue: 1, uploadIntervalUnit: 'week' }), 3_600_000,
    'an unknown unit falls back to hours instead of guessing')

  assert.deepEqual(normalizeUploadInterval({ uploadIntervalValue: 0 }), {
    uploadIntervalValue: 1,
    uploadIntervalUnit: 'hour',
  }, 'a value below the range becomes the shortest interval')
  assert.deepEqual(normalizeUploadInterval({ uploadIntervalValue: 'soon' }), {
    uploadIntervalValue: 1,
    uploadIntervalUnit: 'hour',
  }, 'junk reads as the default instead of NaN')
  assert.deepEqual(normalizeUploadInterval({ uploadIntervalValue: 2.9, uploadIntervalUnit: 'hour' }), {
    uploadIntervalValue: 2,
    uploadIntervalUnit: 'hour',
  }, 'a fractional count is truncated')
  assert.deepEqual(normalizeUploadInterval({ uploadIntervalValue: 99, uploadIntervalUnit: 'day' }), {
    uploadIntervalValue: 30,
    uploadIntervalUnit: 'day',
  }, 'a month is the longest interval that still means something')
  assert.deepEqual(normalizeUploadInterval({ uploadIntervalValue: 9999, uploadIntervalUnit: 'hour' }), {
    uploadIntervalValue: 720,
    uploadIntervalUnit: 'hour',
  }, 'hours are capped at the same thirty days')

  assert.deepEqual(normalizeUploadInterval({ debounceMs: 5_000 }), {
    uploadIntervalValue: 1,
    uploadIntervalUnit: 'hour',
  }, 'the old millisecond quiet period is migrated to the shortest interval')
  assert.deepEqual(normalizeUploadInterval({ debounceMs: 7_200_000 }), {
    uploadIntervalValue: 2,
    uploadIntervalUnit: 'hour',
  }, 'a longer quiet period keeps its length while migrating')
  assert.deepEqual(normalizeUploadInterval({ debounceMs: 7_200_000, uploadIntervalValue: 3 }), {
    uploadIntervalValue: 3,
    uploadIntervalUnit: 'hour',
  }, 'the new keys win over the legacy one')

  assert.ok(
    autoUploadIntervalMs({ uploadIntervalValue: 30, uploadIntervalUnit: 'day' }) > 2 ** 31 - 1,
    'a month does not fit in one setTimeout, which is why the Host arms it in chunks',
  )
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
