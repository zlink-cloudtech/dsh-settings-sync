import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { assertEntryName, crc32, readZip, readZipEntries, readZipFile, writeZipFile, ZIP_LIMITS, ZipError } from '../../lib/zip.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'

const PAYLOAD = Buffer.from('the same snapshot, on another machine\n'.repeat(20))
const NOISY = Buffer.from(Array.from({ length: 400 }, (_, index) => (index * 37) % 256))

test('a written archive reads back byte for byte, directories included', async (t) => {
  const root = await makeRoot('zip-round-trip')
  t.after(() => cleanupRoot(root))
  const target = path.join(root, 'snapshot.zip')
  const written = await writeZipFile(target, [
    { name: 'archive.json', data: Buffer.from('{"format":"x"}') },
    { name: 'profiles/web/package.json', data: PAYLOAD },
    { name: 'profiles/web/data/storages/workspace.json', data: NOISY },
    { name: 'profiles/web/data/empty/', data: Buffer.alloc(0) },
    { name: 'profiles/web/数据/文件.txt', data: Buffer.from('unicode name') },
  ])
  assert.equal(written.entries, 5, 'every entry is written')
  const archive = await readZipFile(target)
  assert.equal(archive.entries.length, 5)
  const byName = new Map(archive.entries.map((entry) => [entry.name, entry]))
  assert.deepEqual(byName.get('profiles/web/package.json').data, PAYLOAD, 'a deflated entry survives the trip')
  assert.deepEqual(byName.get('profiles/web/data/storages/workspace.json').data, NOISY, 'a stored entry survives the trip')
  assert.equal(byName.get('profiles/web/data/empty/').directory, true, 'an empty directory is an entry of its own')
  assert.equal(byName.get('profiles/web/数据/文件.txt').data.toString('utf8'), 'unicode name', 'a UTF-8 name round-trips')
})

test('two exports of the same entries have identical bytes', async (t) => {
  const root = await makeRoot('zip-deterministic')
  t.after(() => cleanupRoot(root))
  const entries = [
    { name: 'archive.json', data: Buffer.from('{"format":"x"}') },
    { name: 'manifest.json', data: Buffer.from('{"files":{}}') },
    { name: 'profiles/web/package.json', data: PAYLOAD },
  ]
  const first = path.join(root, 'a.zip')
  const second = path.join(root, 'b.zip')
  await writeZipFile(first, entries)
  await writeZipFile(second, entries)
  assert.deepEqual(await readFile(first), await readFile(second), 'the fixed DOS timestamp keeps exports reproducible')
})

test('crc32 matches the reference value for a known sequence', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
  assert.equal(crc32(Buffer.alloc(0)), 0)
})

test('entry names may not escape the archive root', () => {
  for (const name of ['/etc/passwd', '../secret', 'a/../../b', 'a\\b', 'C:/x', 'a//b', '', 'a/./b', 'nul\u0000']) {
    assert.throws(() => assertEntryName(name), ZipError, name + ' must be refused')
  }
  assert.equal(assertEntryName('profiles/web/package.json'), 'profiles/web/package.json')
  assert.equal(assertEntryName('profiles/web/empty/'), 'profiles/web/empty')
})

test('the writer refuses duplicate names and an empty archive', async (t) => {
  const root = await makeRoot('zip-writer-refusals')
  t.after(() => cleanupRoot(root))
  await assert.rejects(
    writeZipFile(path.join(root, 'empty.zip'), []),
    (error) => error instanceof ZipError && error.code === 'empty-archive',
  )
  await assert.rejects(
    writeZipFile(path.join(root, 'duplicate.zip'), [
      { name: 'a.txt', data: Buffer.from('one') },
      { name: 'a.txt', data: Buffer.from('two') },
    ]),
    (error) => error instanceof ZipError && error.code === 'duplicate-entry',
  )
})

/** Write a valid archive and hand back its bytes, for local edits. */
async function bytesOf(root, entries) {
  const target = path.join(root, 'valid.zip')
  await writeZipFile(target, entries)
  return readFile(target)
}

/** The offset of the first central-directory header. */
function centralOffset(buffer) {
  for (let offset = 0; offset <= buffer.length - 4; offset += 1) {
    if (buffer.readUInt32LE(offset) === 0x02014b50) return offset
  }
  throw new Error('no central directory')
}

test('a corrupted entry body is refused by its checksum', async (t) => {
  const root = await makeRoot('zip-corrupt')
  t.after(() => cleanupRoot(root))
  const body = Buffer.from(Array.from({ length: 200 }, (_, index) => (index * 53) % 256))
  const bytes = await bytesOf(root, [{ name: 'a.bin', data: body }])
  const at = bytes.indexOf(body)
  assert.notEqual(at, -1, 'the stored payload is visible in a small archive')
  bytes[at] ^= 0xff
  assert.throws(() => readZip(bytes), (error) => error instanceof ZipError && error.code === 'corrupt')
})

test('an encrypted, unsupported or zip64 archive is refused by name', async (t) => {
  const root = await makeRoot('zip-flags')
  t.after(() => cleanupRoot(root))
  const bytes = await bytesOf(root, [{ name: 'a.txt', data: Buffer.from('hello') }])
  const central = centralOffset(bytes)
  const local = bytes.readUInt32LE(central + 42)
  const variants = [
    ['unsupported', (copy) => { copy.writeUInt16LE(1, local + 6); copy.writeUInt16LE(1, central + 8) }],
    ['unsupported', (copy) => { copy.writeUInt16LE(12, local + 8); copy.writeUInt16LE(12, central + 10) }],
    ['unsupported', (copy) => { copy.writeUInt32LE(0xffffffff, central + 20) }],
    ['entry-too-large', (copy) => { copy.writeUInt32LE(ZIP_LIMITS.entryBytes + 1, central + 24) }],
  ]
  for (const [code, mutate] of variants) {
    const copy = Buffer.from(bytes)
    mutate(copy)
    assert.throws(() => readZip(copy), (error) => error instanceof ZipError && error.code === code, code)
  }
})

test('a truncated or foreign file is not mistaken for an archive', async (t) => {
  const root = await makeRoot('zip-truncated')
  t.after(() => cleanupRoot(root))
  assert.throws(() => readZip(Buffer.from('not a zip')), (error) => error instanceof ZipError && error.code === 'corrupt')
  const bytes = await bytesOf(root, [{ name: 'a.txt', data: Buffer.from('hello') }])
  assert.throws(() => readZip(bytes.subarray(0, bytes.length - 10)), (error) => error instanceof ZipError)
  await assert.rejects(readZipFile(path.join(root, 'missing.zip')), (error) => error instanceof ZipError && error.code === 'missing')
  await writeFile(path.join(root, 'empty.zip'), '')
  await assert.rejects(readZipFile(path.join(root, 'empty.zip')), (error) => error instanceof ZipError && error.code === 'corrupt')
})

test('named entries are read without the rest of the archive', async (t) => {
  const root = await makeRoot('zip-entries')
  t.after(() => cleanupRoot(root))
  const target = path.join(root, 'snapshot.zip')
  await writeZipFile(target, [
    { name: 'archive.json', data: Buffer.from('{"format":"x"}') },
    { name: 'manifest.json', data: PAYLOAD },
    { name: 'profiles/web/data/blob.bin', data: NOISY },
  ])
  const read = await readZipEntries(target, ['archive.json', 'manifest.json', 'absent.json'])
  assert.equal(read.count, 3, 'the central directory count is reported')
  assert.deepEqual([...read.entries.keys()].sort(), ['archive.json', 'manifest.json'], 'only the named entries are returned')
  assert.deepEqual(read.entries.get('manifest.json'), PAYLOAD, 'a deflated entry is inflated and verified')
  await writeFile(path.join(root, 'junk.zip'), 'not a zip at all, just text that is long enough')
  await assert.rejects(readZipEntries(path.join(root, 'junk.zip'), ['archive.json']), (error) => error instanceof ZipError && error.code === 'corrupt')
  await assert.rejects(readZipEntries(path.join(root, 'missing.zip'), ['archive.json']), (error) => error instanceof ZipError && error.code === 'missing')
  const bytes = await readFile(target)
  const flipped = Buffer.from(bytes)
  flipped[45] ^= 0xff // inside the data of archive.json, after its 30-byte header and 12-byte name
  await writeFile(path.join(root, 'flipped.zip'), flipped)
  await assert.rejects(readZipEntries(path.join(root, 'flipped.zip'), ['archive.json']), (error) => error instanceof ZipError)
})
