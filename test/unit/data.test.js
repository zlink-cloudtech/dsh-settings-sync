import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  collectTextFiles,
  copyPathTo,
  DataPathError,
  DEFAULT_DATA_PATHS,
  describeKnownDataPaths,
  hashPath,
  installedPackages,
  KNOWN_DATA_PATHS,
  listDirectory,
  normalizeDataPath,
  normalizeDataPaths,
  restorePath,
  warningsFor,
} from '../../lib/data.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'
import { exists } from '../support/paths.js'

/** One home directory for a test. */
async function home(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

test('a path inside the home is stored relative, and anything else is rejected', async (t) => {
  const root = await home(t, 'data-normalize')
  assert.deepEqual(normalizeDataPath(root, 'storages/workspace.json'), { ok: true, path: 'storages/workspace.json' })
  assert.deepEqual(normalizeDataPath(root, path.join(root, 'dsh-ssh.json')), { ok: true, path: 'dsh-ssh.json' })
  assert.equal(normalizeDataPath(root, '../outside.json').ok, false, 'a parent climb is refused')
  assert.equal(normalizeDataPath(root, '/etc/passwd').ok, false, 'an absolute path elsewhere is refused')
  assert.equal(normalizeDataPath(root, '').ok, false, 'an empty path is refused')
  assert.equal(normalizeDataPath(root, 'storages/../..').ok, false, 'an embedded climb is refused')
})

test('a list drops duplicates and reports what it refused', async (t) => {
  const root = await home(t, 'data-normalize-list')
  const result = normalizeDataPaths(root, ['a.json', 'a.json', '../b.json', 'storages/c.json'])
  assert.deepEqual(result.paths, ['a.json', 'storages/c.json'])
  assert.equal(result.rejected.length, 1)
  assert.equal(result.rejected[0].code, 'invalid-path', 'a parent climb is reported as an invalid path')
})

test('the default list is one small file every machine has', () => {
  assert.deepEqual([...DEFAULT_DATA_PATHS], ['storages/workspace.json'])
})

/** Every package a recommended entry depends on, as if all of them were installed. */
const EVERY_OWNER = KNOWN_DATA_PATHS.flatMap((entry) => entry.plugins ?? [])

test('the recommended list offers the task board but never a path it would warn about', async (t) => {
  const root = await home(t, 'data-known')
  const rows = await describeKnownDataPaths(root, 'web', EVERY_OWNER)
  const paths = rows.map((row) => row.path)
  assert.ok(paths.includes('task-board/ledger-v2.json'), 'the task board is offered while its plugin is installed')
  assert.ok(!paths.includes('storages/mcp_connector.json'), 'the connector store is no longer offered')
  assert.ok(paths.includes('AGENTS.md'), 'the global instructions file is offered')
  assert.deepEqual(
    rows.filter((row) => row.warnings.length > 0).map((row) => row.id),
    [],
    'an offered path is never one the settings page would warn about',
  )
})

test('the global instructions file is offered as one file under the Harness home', async (t) => {
  const root = await home(t, 'data-known-agents')
  const entry = KNOWN_DATA_PATHS.find((candidate) => candidate.id === 'agents')
  assert.equal(entry?.path, 'AGENTS.md', 'the recommended list names the home-root instructions file')

  const before = (await describeKnownDataPaths(root, 'web')).find((row) => row.id === 'agents')
  assert.equal(before.exists, false, 'a home without instructions shows the path as absent, not as an error')
  assert.equal(before.path, 'AGENTS.md')

  await writeFile(path.join(root, 'AGENTS.md'), '# Global rules\n', 'utf8')
  const after = (await describeKnownDataPaths(root, 'web')).find((row) => row.id === 'agents')
  assert.equal(after.exists, true)
  assert.equal(after.kind, 'file')
})

test('the plugin market state file is offered for the running profile and does not warn', async (t) => {
  const root = await home(t, 'data-known-market')
  const market = ['dshmarket']
  const row = (await describeKnownDataPaths(root, 'web', market)).find((candidate) => candidate.id === 'marketFavorites')
  assert.ok(row, 'the recommended list offers the plugin market state file')
  assert.equal(row.path, 'profiles/web/.dsh-market/state.json', 'the path names the running profile directory')
  assert.deepEqual(row.warnings, [], 'the market state is user-chosen data, not rebuilt data')
  assert.equal(row.exists, false, 'a profile without market state shows the path as absent')

  const state = path.join(root, 'profiles', 'web', '.dsh-market', 'state.json')
  await mkdir(path.dirname(state), { recursive: true })
  await writeFile(state, '{"favorites":["https://github.com/example/plugin"]}\n', 'utf8')
  const present = (await describeKnownDataPaths(root, 'web', market)).find((candidate) => candidate.id === 'marketFavorites')
  assert.equal(present.exists, true)
  assert.equal(present.kind, 'file')

  const other = (await describeKnownDataPaths(root, 'dsh-tui', market)).find((candidate) => candidate.id === 'marketFavorites')
  assert.equal(other.path, 'profiles/dsh-tui/.dsh-market/state.json', 'the path follows the running profile name')
  assert.ok(warningsFor('profiles/web/settings.json').includes('generated'), 'other paths under profiles/ are still warned about')
})

test('a plugin entry is recommended only while one of its plugins is installed', async (t) => {
  const root = await home(t, 'data-known-installed')
  const ids = async (installed) => (await describeKnownDataPaths(root, 'web', installed)).map((row) => row.id)

  assert.deepEqual(await ids([]), ['workspace', 'agents'], 'without plugins only the entries DSH itself writes are recommended')
  assert.deepEqual(await ids(), ['workspace', 'agents'], 'an unknown install set is treated as no plugins')
  assert.ok((await ids(['dshmarket'])).includes('marketFavorites'), 'Plugin Market favorites appear once the market is installed')
  assert.ok(!(await ids(['dshmarket'])).includes('taskBoard'), 'the task board stays hidden without its plugin')
  assert.ok((await ids(['@zlink-cloudtech/dsh-remote'])).includes('ssh'), 'the bundle that ships the SSH plugin also counts')
  for (const entry of KNOWN_DATA_PATHS.filter((candidate) => candidate.plugins !== undefined)) {
    for (const name of entry.plugins) {
      assert.ok((await ids([name])).includes(entry.id), `"${entry.id}" is recommended while ${name} is installed`)
    }
  }
})

test('the installed set reads both dependencies and bundles of the profile manifest', () => {
  const manifest = { dependencies: { dshmarket: '1.0.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'dsh-windows-mcp', 3] } } }
  assert.deepEqual([...installedPackages(manifest)].sort(), ['@deepseek-ai/dsh-base', 'dsh-windows-mcp', 'dshmarket'])
  assert.equal(installedPackages(undefined).size, 0, 'a missing manifest installs nothing')
  assert.equal(installedPackages([]).size, 0, 'a malformed manifest installs nothing')
  assert.equal(installedPackages({ dependencies: [] }).size, 0, 'malformed dependencies are ignored')
})

test('a directory digest depends on content, not on creation order', async (t) => {
  const root = await home(t, 'data-hash')
  const first = path.join(root, 'first')
  const second = path.join(root, 'second')
  await mkdir(path.join(first, 'nested'), { recursive: true })
  await writeFile(path.join(first, 'a.json'), '{"a":1}\n', 'utf8')
  await writeFile(path.join(first, 'nested', 'b.json'), '{"b":2}\n', 'utf8')
  await mkdir(path.join(second, 'nested'), { recursive: true })
  await writeFile(path.join(second, 'nested', 'b.json'), '{"b":2}\n', 'utf8')
  await writeFile(path.join(second, 'a.json'), '{"a":1}\n', 'utf8')

  const left = await hashPath(first)
  const right = await hashPath(second)
  assert.equal(left.sha256, right.sha256, 'the same tree hashes the same wherever it was written')
  assert.equal(left.files, 2)

  await writeFile(path.join(second, 'a.json'), '{"a":3}\n', 'utf8')
  const changed = await hashPath(second)
  assert.notEqual(changed.sha256, left.sha256, 'different content changes the digest')
})

test('a missing path has no digest', async (t) => {
  const root = await home(t, 'data-hash-missing')
  assert.equal(await hashPath(path.join(root, 'nope')), undefined)
})

test('a browse listing has crumbs, directories first, and a hidden flag', async (t) => {
  const root = await home(t, 'data-list')
  await mkdir(path.join(root, 'storages'), { recursive: true })
  await writeFile(path.join(root, 'dsh-ssh.json'), '{"version":1}\n', 'utf8')
  await writeFile(path.join(root, '.env'), '', 'utf8')

  const listing = await listDirectory(root, '')
  assert.deepEqual(listing.crumbs, [{ path: '' }])
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['storages', '.env', 'dsh-ssh.json'], 'directories come first')
  assert.equal(listing.entries.find((entry) => entry.name === '.env').hidden, true)

  const nested = await listDirectory(root, 'storages')
  assert.deepEqual(nested.crumbs, [{ path: '' }, { path: 'storages' }])
})

test('a browse listing refuses a path outside the home and a plain file', async (t) => {
  const root = await home(t, 'data-list-refuse')
  await writeFile(path.join(root, 'dsh-ssh.json'), '{}\n', 'utf8')
  await assert.rejects(() => listDirectory(root, '..'), (error) => error instanceof DataPathError && error.code === 'invalid-path')
  await assert.rejects(() => listDirectory(root, 'dsh-ssh.json'), (error) => error instanceof DataPathError && error.code === 'not-a-directory')
})

test('a restore mirrors one directory: extra files and extra empty folders go away', async (t) => {
  const root = await home(t, 'data-restore')
  const snapshot = path.join(root, 'snapshot')
  const target = path.join(root, 'target')
  await mkdir(path.join(snapshot, 'kept'), { recursive: true })
  await writeFile(path.join(snapshot, 'kept', 'a.json'), '{"a":1}\n', 'utf8')
  await mkdir(path.join(target, 'kept'), { recursive: true })
  await writeFile(path.join(target, 'kept', 'a.json'), 'old\n', 'utf8')
  await writeFile(path.join(target, 'extra.json'), 'extra\n', 'utf8')
  await mkdir(path.join(target, 'empty'), { recursive: true })

  const result = await restorePath(snapshot, target, 'directory')
  assert.equal(result.written, 1)
  assert.equal(result.removed, 2, 'the extra file and the extra empty folder are gone')
  assert.equal(await readFile(path.join(target, 'kept', 'a.json'), 'utf8'), '{"a":1}\n')
  assert.equal(await exists(path.join(target, 'extra.json')), false)
  assert.equal(await exists(path.join(target, 'empty')), false)
})

test('copying a directory into the worktree skips symbolic links', async (t) => {
  const root = await home(t, 'data-copy')
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  await mkdir(source, { recursive: true })
  await writeFile(path.join(source, 'a.json'), '{}\n', 'utf8')
  await writeFile(path.join(root, 'outside.json'), '{}\n', 'utf8')
  const { symlink } = await import('node:fs/promises')
  await symlink(path.join(root, 'outside.json'), path.join(source, 'link.json'))

  const result = await copyPathTo(source, target)
  assert.equal(result.files, 1)
  assert.equal(result.skipped, 1)
  assert.equal(await exists(path.join(target, 'link.json')), false, 'a link target is never followed')
})

test('warning identifiers name the risky shapes the page explains', () => {
  assert.deepEqual(warningsFor('.credentials.yaml'), ['credentials'])
  assert.deepEqual(warningsFor('sessions/abc.json'), ['sessions'])
  assert.deepEqual(warningsFor('storages/dsh-context/a.json'), ['generated'])
  assert.deepEqual(warningsFor('storages/mcp_connector.json'), ['connector'])
  assert.deepEqual(warningsFor('storages/workspace.json'), [])
})

test('a credential scan reads text files and skips binary ones', async (t) => {
  const root = await home(t, 'data-scan')
  await mkdir(path.join(root, 'dir'), { recursive: true })
  await writeFile(path.join(root, 'dir', 'a.json'), '{"x":1}\n', 'utf8')
  await writeFile(path.join(root, 'dir', 'b.bin'), Buffer.from([0, 1, 2, 3]))

  const scanned = await collectTextFiles(path.join(root, 'dir'))
  assert.deepEqual(scanned.files.map((file) => file.rel), ['a.json'])
  assert.equal(scanned.skipped, 1)
})
