import assert from 'node:assert/strict'
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { ARCHIVE_FORMAT, ARCHIVE_VERSION } from '../../lib/archive.js'
import {
  archiveFileName,
  browseLocal,
  expandDirectory,
  findSameArchive,
  freeName,
  isArchiveId,
  listArchives,
  nameSegment,
  nameStamp,
} from '../../lib/archive-store.js'
import { writeZipFile } from '../../lib/zip.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'

/** A minimal archive: the marker and a manifest, which is all a listing reads. */
async function tinyArchive(target, { profile = 'web', createdAt, environment = { id: 'main', name: 'Default', branch: 'main' } } = {}) {
  const marker = { format: ARCHIVE_FORMAT, schemaVersion: ARCHIVE_VERSION, profile, branch: environment.branch, environment, createdAt }
  const manifest = { profile, device: 'mac-1', files: { [`profiles/${profile}/package.json`]: { sha256: 'x' } }, data: { 'a.json': {} } }
  await writeZipFile(target, [
    { name: 'archive.json', data: Buffer.from(JSON.stringify(marker)) },
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
  ])
}

test('an archive name carries the profile, the environment, the local time and the device', () => {
  const at = new Date(2026, 11, 17, 9, 5, 7)
  assert.equal(nameStamp(at), '20261217-090507')
  assert.equal(
    archiveFileName({ profile: 'web', environment: '测试环境', branch: 'env/e-1', device: 'WangHQ-Mac.local-ca3a59', at }),
    'web_测试环境_20261217-090507_WangHQ-Mac-ca3a59.zip',
  )
  assert.equal(archiveFileName({ profile: 'web', environment: '', branch: 'env/team_home', device: '', at }),
    'web_env-team-home_20261217-090507_device.zip', 'an empty name falls back to the branch, and _ never leaks into a segment')
  assert.equal(archiveFileName({ profile: 'web', at }), 'web_default_20261217-090507_device.zip')
  assert.equal(nameSegment('a'.repeat(80), 'x').length, 40, 'a long environment name is cut')
  assert.equal(nameSegment('///', 'fallback'), 'fallback')
})

test('an archive id is a plain .zip file name and nothing else', () => {
  assert.equal(isArchiveId('web_main_20261217-090507_mac.zip'), true)
  for (const bad of ['', '../x.zip', 'a/b.zip', 'a\\b.zip', '.hidden.zip', 'x.txt', 42, null, 'x'.repeat(300) + '.zip']) {
    assert.equal(isArchiveId(bad), false, `${String(bad).slice(0, 20)} is refused`)
  }
})

test('a folder path must be absolute or start at the home directory', () => {
  assert.equal(expandDirectory('~'), homedir())
  assert.equal(expandDirectory('~/archives'), path.join(homedir(), 'archives'))
  assert.equal(expandDirectory('/tmp/a/../b'), path.resolve('/tmp/b'))
  assert.equal(expandDirectory('relative'), undefined)
  assert.equal(expandDirectory(''), undefined)
})

test('a listing is newest first, skips foreign and damaged files, and reuses its cache', async (t) => {
  const root = await makeRoot('archive-store-list')
  t.after(() => cleanupRoot(root))
  const dir = path.join(root, 'folder')
  const cacheFile = path.join(root, 'index.json')
  assert.deepEqual(await listArchives(dir, { profile: 'web', cacheFile }), { exists: false, archives: [], skipped: { foreign: 0, corrupt: 0 } })
  await mkdir(dir)
  await tinyArchive(path.join(dir, 'old.zip'), { createdAt: '2026-01-01T00:00:00.000Z' })
  await tinyArchive(path.join(dir, 'new.zip'), { createdAt: '2026-06-01T00:00:00.000Z' })
  await tinyArchive(path.join(dir, 'other.zip'), { profile: 'cli', createdAt: '2026-07-01T00:00:00.000Z' })
  await writeFile(path.join(dir, 'broken.zip'), 'nope')
  await writeFile(path.join(dir, 'readme.txt'), 'ignored')
  const first = await listArchives(dir, { profile: 'web', cacheFile })
  assert.deepEqual(first.archives.map((row) => row.id), ['new.zip', 'old.zip'])
  assert.deepEqual(first.skipped, { foreign: 1, corrupt: 1 })
  assert.equal(first.archives[0].device, 'mac-1')
  assert.deepEqual(first.archives[0].files, ['package.json'])
  assert.deepEqual(first.archives[0].dataPaths, ['a.json'])

  await writeFile(path.join(dir, 'broken.zip'), 'still nope, but a different size')
  const second = await listArchives(dir, { profile: 'web', cacheFile })
  assert.deepEqual(second.archives.map((row) => row.id), ['new.zip', 'old.zip'], 'a changed file is described again')

  await tinyArchive(path.join(dir, 'nodate.zip'), {})
  await utimes(path.join(dir, 'nodate.zip'), new Date('2025-01-01'), new Date('2025-01-01'))
  const third = await listArchives(dir, { profile: 'web', cacheFile })
  assert.equal(third.archives.at(-1).id, 'nodate.zip', 'an archive without a creation time sorts by its file time')
})

test('a free name gets a numeric suffix and equal bytes are found again', async (t) => {
  const root = await makeRoot('archive-store-names')
  t.after(() => cleanupRoot(root))
  assert.equal(await freeName(root, 'a.zip'), 'a.zip')
  await writeFile(path.join(root, 'a.zip'), 'one')
  await writeFile(path.join(root, 'a-2.zip'), 'two')
  assert.equal(await freeName(root, 'a.zip'), 'a-3.zip')
  assert.equal(await findSameArchive(root, Buffer.from('two')), 'a-2.zip')
  assert.equal(await findSameArchive(root, Buffer.from('six')), undefined, 'same size, other bytes is not the same archive')
  assert.equal(await findSameArchive(path.join(root, 'missing'), Buffer.from('two')), undefined)
})

test('the local browser lists folders, zips in zip mode, and never follows links', async (t) => {
  const root = await makeRoot('archive-store-browse')
  t.after(() => cleanupRoot(root))
  await mkdir(path.join(root, 'sub'))
  await mkdir(path.join(root, '.hidden'))
  await writeFile(path.join(root, 'b.zip'), 'zip bytes')
  await writeFile(path.join(root, 'c.txt'), 'text')
  await symlink(path.join(root, 'sub'), path.join(root, 'link'))
  const dirs = await browseLocal(root)
  assert.deepEqual(dirs.entries.map((entry) => entry.name), ['.hidden', 'sub'], 'folder mode lists folders only')
  assert.equal(dirs.entries[0].hidden, true)
  assert.equal(dirs.parent, path.dirname(root))
  const zips = await browseLocal(root, { mode: 'zip' })
  assert.deepEqual(zips.entries.map((entry) => entry.name), ['.hidden', 'sub', 'b.zip'])
  assert.equal(zips.entries[2].size, 9)
  assert.equal((await browseLocal('')).path, homedir(), 'an empty path starts at the home directory')
  assert.equal((await browseLocal('/')).parent, null)
  await assert.rejects(browseLocal('relative'), /absolute/)
  await assert.rejects(browseLocal(path.join(root, 'missing')), /does not exist/)
  await assert.rejects(browseLocal(path.join(root, 'c.txt')), /not a directory/)
})
