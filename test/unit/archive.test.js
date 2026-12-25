import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

import { ArchiveError, ARCHIVE_FORMAT, ARCHIVE_VERSION, archiveProfileRoot, buildArchiveDocument, isSafeDataKey, validateArchive } from '../../lib/archive.js'

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** One valid archive, with the pieces a test can mutate. */
function snapshot() {
  const config = Buffer.from('{"name":"web"}\n')
  const data = Buffer.from('{"ssh":"host"}\n')
  const manifest = {
    schemaVersion: 3,
    profile: 'web',
    files: {
      'profiles/web/package.json': { sha256: digest(config), bytes: config.length },
    },
    data: {
      'dsh-ssh.json': { kind: 'file', sha256: digest(data), bytes: data.length, files: 1, emptyDirectories: 0 },
    },
  }
  const body = [
    { name: 'manifest.json', directory: false, data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n') },
    { name: 'profiles/web/package.json', directory: false, data: config },
    { name: 'profiles/web/data/dsh-ssh.json', directory: false, data },
  ]
  const document = buildArchiveDocument({ profile: 'web', environment: { id: 'main', name: 'Default' }, branch: 'main', entries: body })
  const entries = [
    { name: 'archive.json', directory: false, data: Buffer.from(JSON.stringify(document, null, 2) + '\n') },
    ...body,
  ]
  return { entries, manifest, config, data, document }
}

/** Replace one entry and return a fresh array. */
function replace(entries, name, data) {
  return entries.map((entry) => (entry.name === name ? { ...entry, data } : entry))
}

test('a valid archive describes its profile, files and data paths', () => {
  const { entries } = snapshot()
  const described = validateArchive(entries, { profile: 'web' })
  assert.equal(described.document.format, ARCHIVE_FORMAT)
  assert.equal(described.document.schemaVersion, ARCHIVE_VERSION)
  assert.deepEqual(described.configFiles.map((row) => row.file), ['package.json'])
  assert.deepEqual(described.dataPaths.map((row) => row.key), ['dsh-ssh.json'])
  assert.equal(described.dataPaths[0].kind, 'file')
  assert.equal(described.entries, 4)
  assert.equal(described.files, 3)
  assert.equal(archiveProfileRoot('web'), 'profiles/web/')
})

test('an archive for another profile, or no archive at all, is refused', () => {
  const { entries } = snapshot()
  assert.throws(
    () => validateArchive(entries, { profile: 'other' }),
    (error) => error instanceof ArchiveError && error.code === 'foreign-profile',
  )
  assert.throws(
    () => validateArchive(entries.filter((entry) => entry.name !== 'archive.json'), { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'not-archive',
  )
  const wrongFormat = replace(entries, 'archive.json', Buffer.from(JSON.stringify({ format: 'other', schemaVersion: 1 })))
  assert.throws(
    () => validateArchive(wrongFormat, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'not-archive',
  )
  const future = replace(entries, 'archive.json', Buffer.from(JSON.stringify({ format: ARCHIVE_FORMAT, schemaVersion: 99 })))
  assert.throws(
    () => validateArchive(future, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'unsupported-version',
  )
})

test('the manifest profile must match the marker and the running profile', () => {
  const { entries, manifest } = snapshot()
  const changed = JSON.stringify({ ...manifest, profile: 'other' })
  const mutated = replace(entries, 'manifest.json', Buffer.from(changed))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'foreign-profile',
  )
})

test('a file whose bytes do not match the manifest is refused before it is applied', () => {
  const { entries } = snapshot()
  const mutated = replace(entries, 'profiles/web/package.json', Buffer.from('{"name":"evil"}'))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('a plugin data path whose tree does not match the manifest is refused', () => {
  const { entries } = snapshot()
  const mutated = replace(entries, 'profiles/web/data/dsh-ssh.json', Buffer.from('{"ssh":"other"}'))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('an undescribed file, an unexpected root entry and an unknown data path are refused', () => {
  const { entries } = snapshot()
  const extraFile = [...entries, { name: 'profiles/web/extra.txt', directory: false, data: Buffer.from('x') }]
  assert.throws(
    () => validateArchive(extraFile, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
  const extraRoot = [...entries, { name: 'index.json', directory: false, data: Buffer.from('{}') }]
  assert.throws(
    () => validateArchive(extraRoot, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
  const extraData = [...entries, { name: 'profiles/web/data/other.json', directory: false, data: Buffer.from('x') }]
  assert.throws(
    () => validateArchive(extraData, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('a data key that could escape the Harness home is never accepted', () => {
  const { entries, manifest } = snapshot()
  const changed = {
    ...manifest,
    data: { '../outside.json': manifest.data['dsh-ssh.json'] },
  }
  const mutated = replace(entries, 'manifest.json', Buffer.from(JSON.stringify(changed)))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
  assert.equal(isSafeDataKey('storages/workspace.json'), true)
  assert.equal(isSafeDataKey('../secret'), false)
  assert.equal(isSafeDataKey('/etc/passwd'), false)
})

test('the marker counts are checked against the entries themselves', () => {
  const { entries, document } = snapshot()
  const wrongCount = replace(entries, 'archive.json', Buffer.from(JSON.stringify({ ...document, entries: 99 })))
  assert.throws(
    () => validateArchive(wrongCount, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
  const wrongBytes = replace(entries, 'archive.json', Buffer.from(JSON.stringify({ ...document, bytes: 99 })))
  assert.throws(
    () => validateArchive(wrongBytes, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('a manifest that names no configuration file cannot be applied', () => {
  const { entries, manifest } = snapshot()
  const changed = JSON.stringify({ ...manifest, files: {} })
  const mutated = replace(entries, 'manifest.json', Buffer.from(changed))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('a digest that is not a full or short sha256 is not trusted', () => {
  const { entries, manifest } = snapshot()
  const changed = {
    ...manifest,
    files: { 'profiles/web/package.json': { ...manifest.files['profiles/web/package.json'], sha256: 'ab' } },
  }
  const mutated = replace(entries, 'manifest.json', Buffer.from(JSON.stringify(changed)))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('a data path without a manifest digest is refused instead of trusted', () => {
  const { entries, manifest } = snapshot()
  const changed = { ...manifest, data: { 'dsh-ssh.json': { kind: 'file', bytes: 1 } } }
  const mutated = replace(entries, 'manifest.json', Buffer.from(JSON.stringify(changed)))
  assert.throws(
    () => validateArchive(mutated, { profile: 'web' }),
    (error) => error instanceof ArchiveError && error.code === 'corrupt',
  )
})

test('buildArchiveDocument counts the files and bytes it describes', () => {
  const { entries, document } = snapshot()
  assert.equal(document.entries, 4)
  assert.equal(document.files, 3)
  assert.equal(document.bytes, entries.slice(1).reduce((total, entry) => total + entry.data.length, 0))
})