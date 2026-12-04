import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_B, packageJson } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote, syncRepoDir } from '../support/remote.js'

async function setup(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  return { root, remote }
}

/** Absolute path of a data path inside a device's Harness home. */
function homePath(device, rel) {
  return path.join(device.home, ...rel.split('/'))
}

async function writeData(device, rel, content) {
  const absolute = homePath(device, rel)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content, 'utf8')
}

async function readData(device, rel) {
  return await readFile(homePath(device, rel), 'utf8')
}

/** The two versions a seeded device needs for a restore: one upload, then one change. */
async function twoVersions(t, label) {
  const { root, remote } = await setup(t, label)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  dropRemoteFile(device, 'profiles/web/pnpm-workspace.yaml', { message: 'drop the workspace file' })
  return { root, remote, device }
}

test('history lists every upload newest first with the files it touched', async (t) => {
  const { root, remote } = await setup(t, 'history-list')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  assert.equal((await device.engine.push()).ok, true)

  const listed = await device.engine.history()
  assert.equal(listed.ok, true)
  assert.equal(listed.action, 'history')
  assert.equal(listed.branch, 'main')
  assert.equal(listed.message, '2 version(s)')
  assert.equal(listed.versions.length, 2)

  const [newest, oldest] = listed.versions
  assert.notEqual(newest.hash, oldest.hash, 'the two uploads are two versions')
  assert.equal(newest.hash.startsWith(newest.short), true, 'the short hash addresses the same commit')
  assert.equal(Number.isNaN(Date.parse(newest.at)), false, 'a version carries a parseable timestamp')
  assert.equal(String(newest.author).length > 0, true)
  assert.equal(newest.subject.startsWith('sync: '), true)
  assert.deepEqual(newest.files, ['cordis.patch.yml'], 'the manifest is plumbing, not a version file')
  assert.deepEqual(oldest.files.sort(), ['cordis.patch.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])
})

test('a version diff shows the change that upload introduced', async (t) => {
  const { root, remote } = await setup(t, 'diff-between-versions')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  assert.equal((await device.engine.push()).ok, true)

  const versions = (await device.engine.history()).versions
  const diff = await device.engine.versionDiff(versions[0].hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.action, 'versionDiff')
  assert.equal(diff.branch, 'main')
  assert.equal(diff.version.hash, versions[0].hash, 'the answer names the version it describes')
  assert.equal(diff.base.hash, versions[1].hash, 'a version is compared with the version it replaced')
  assert.deepEqual(
    diff.files.map((file) => ({ path: file.path, status: file.status })),
    [{ path: 'cordis.patch.yml', status: 'modified' }],
  )
  assert.equal(diff.files[0].deletions > 0, true, 'the replaced rows are counted as removed')
  assert.equal(diff.files[0].additions > 0, true, 'the new patch layer is counted as added')
  assert.match(diff.patch, /^diff --git a\/cordis\.patch\.yml b\/cordis\.patch\.yml$/m, 'the patch path is profile-relative')
  assert.match(diff.patch, /^\+\[\]$/m)
  assert.match(diff.patch, /^-- id: agent-default-model$/m)
  assert.doesNotMatch(diff.patch, /manifest\.json/, 'the repository manifest is not part of a version')
  assert.equal(diff.truncated, false)
})

test('a version diff of the first upload lists what it introduced', async (t) => {
  const { root, remote } = await setup(t, 'diff-first-version')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const [only] = (await device.engine.history()).versions
  const diff = await device.engine.versionDiff(only.hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.base, undefined, 'a root commit has nothing to compare with')
  const patchFile = diff.files.find((file) => file.path === 'cordis.patch.yml')
  assert.ok(patchFile, 'the first upload introduced the patch layer')
  assert.equal(patchFile.status, 'added')
  assert.match(diff.patch, /^\+# profile patch$/m, 'every row of a first upload reads as added')
})

test('a merge version is diffed against its first parent', async (t) => {
  const { root, remote } = await setup(t, 'diff-merge')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'side'], { stdio: 'ignore' })
  await writeFile(path.join(repo, 'profiles', 'web', 'cordis.patch.yml'), '# from the side branch\n', 'utf8')
  execFileSync('git', ['-C', repo, 'commit', '-q', '-am', 'a side branch upload'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'checkout', '-q', 'main'], { stdio: 'ignore' })
  const tip = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['-C', repo, 'merge', '--no-ff', '-q', '-m', 'merge the side branch', 'side'], { stdio: 'ignore' })
  const merged = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.notEqual(merged, tip, 'the merge is its own version')

  const diff = await device.engine.versionDiff(merged)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.base.hash, tip, 'a merge is compared with the tip it landed on')
  assert.match(diff.patch, /^\+# from the side branch$/m)
  assert.deepEqual(diff.files.map((file) => file.path), ['cordis.patch.yml'])
})

test('a version diff reports a binary file and cuts an unreadable one short', async (t) => {
  const { root, remote } = await setup(t, 'diff-binary')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  assert.equal((await device.engine.push()).ok, true)
  await mkdir(path.dirname(homePath(device, 'storages/workspace.json')), { recursive: true })
  await writeFile(homePath(device, 'storages/workspace.json'), Buffer.from([0, 1, 2, 3, 0, 255]))
  assert.equal((await device.engine.push()).ok, true)

  const binary = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(binary.ok, true, binary.message)
  const dataFile = binary.files.find((file) => file.path === 'data/storages/workspace.json')
  assert.ok(dataFile, 'the data file is part of the version diff')
  assert.equal(dataFile.binary, true, 'a binary file has no line counts to report')
  assert.equal(dataFile.additions, 0)
  assert.equal(dataFile.deletions, 0)
  assert.match(binary.patch, /^Binary files .* differ$/m)

  // A single huge line stays under the line budget but still must not be sent whole.
  await writeProfile(device, 'cordis.patch.yml', '# ' + 'x'.repeat(220_000) + '\n')
  assert.equal((await device.engine.push()).ok, true)
  const longLine = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(longLine.truncated, true, 'an oversized patch is cut')
  assert.equal(longLine.patch.length, 200_000, 'the patch stops at the character cap')
})

test('a version diff lists files only when the change is too large to render', async (t) => {
  const { root, remote } = await setup(t, 'diff-too-large')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const rows = Array.from({ length: 2100 }, (_, index) => 'row ' + index).join('\n') + '\n'
  await writeProfile(device, 'cordis.patch.yml', rows)
  assert.equal((await device.engine.push()).ok, true)

  const diff = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.truncated, true, 'a change above the line budget is summarised, not rendered')
  assert.equal(diff.patch, '')
  assert.deepEqual(diff.files.map((file) => ({ path: file.path, status: file.status })), [
    { path: 'cordis.patch.yml', status: 'modified' },
  ])
  assert.equal(diff.files[0].additions, 2100)
})

test('a version diff refuses a hash the repository does not know', async (t) => {
  const { device } = await twoVersions(t, 'diff-unknown')
  const before = await readProfile(device, 'cordis.patch.yml')

  const unknown = await device.engine.versionDiff('0123456789abcdef0123456789abcdef01234567')
  assert.equal(unknown.ok, false)
  assert.equal(unknown.blocked, 'unknown-version')
  assert.match(unknown.message, /no version/)
  const empty = await device.engine.versionDiff('')
  assert.equal(empty.ok, false)
  assert.equal(empty.blocked, 'unknown-version')

  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused diff leaves the profile alone')
  const status = await device.engine.status()
  assert.equal(status.dirty, false, 'showing a diff never touches the worktree')
})

test('history takes a bounded limit and reports an empty repository', async (t) => {
  const { device } = await twoVersions(t, 'history-limit')
  assert.equal((await device.engine.history({ limit: 1 })).versions.length, 1)
  assert.equal((await device.engine.history({ limit: 1 })).limit, 1)
  assert.equal((await device.engine.history({ limit: 500 })).limit, 100, 'the limit is capped')
  assert.equal((await device.engine.history({ limit: 0 })).limit, 20, 'zero falls back to the default')

  const { root } = await setup(t, 'history-empty')
  const fresh = await makeDevice(root, 'device-empty')
  const empty = await fresh.engine.history()
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.versions, [], 'a repository with no commit has no versions')
  assert.equal(empty.message, 'no versions yet')
})

test('restoring an earlier version mirrors it and leaves the branch tip alone', async (t) => {
  const { device } = await twoVersions(t, 'restore-mirror')
  const download = await device.engine.pull({ confirm: true })
  assert.equal(download.ok, true, download.message)
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'the tip does not carry the file')

  const before = await device.engine.status()
  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.willWrite, ['pnpm-workspace.yaml'])
  assert.deepEqual(preview.willDelete, [])
  assert.equal(preview.dryRun, true)
  assert.equal(preview.version.hash, oldest.hash)

  const refused = await device.engine.restoreVersion(oldest.hash)
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.equal(refused.reason, 'restore')
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'nothing is written before consent')

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(await readProfile(device, 'pnpm-workspace.yaml'), 'packages:\n  - .\n')
  assert.ok(restored.backupDir, 'a rollback point is taken before the restore')
  assert.equal(restored.restartRequired, true)

  const after = await device.engine.status()
  assert.equal(after.head, before.head, 'restoring a version never moves the branch tip')
  assert.equal(after.dirty, false, 'the sync worktree stays clean')

  const undo = await device.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'rollback undoes the restore')
})

test('a restore preview shows the line diff between this device and that version', async (t) => {
  const { device } = await twoVersions(t, 'restore-diff')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const oldest = (await device.engine.history()).versions[1]

  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  const row = preview.changes.files.find((file) => file.path === 'pnpm-workspace.yaml')
  assert.ok(row, JSON.stringify(preview.changes))
  assert.equal(row.status, 'added', 'the version carries a file this device no longer has')
  assert.equal(row.deletions, 0)
  assert.match(row.patch, /^new file mode 100644$/m)
  assert.match(row.patch, /^\+packages:$/m)
  assert.equal(
    await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')),
    false,
    'a preview writes nothing',
  )

  const refused = await device.engine.restoreVersion(oldest.hash, { withPatch: true })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.ok(refused.changes, 'the confirmation carries the same diff')
})

test('a restore preview without the diff option reads no patch', async (t) => {
  const { device } = await twoVersions(t, 'restore-no-patch')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.equal(preview.changes, undefined)
  assert.deepEqual(preview.willWrite, ['pnpm-workspace.yaml'], 'the file list is still reported')
})

test('restoring the version this device already matches writes nothing', async (t) => {
  const { device } = await twoVersions(t, 'restore-noop')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const before = await device.engine.readState()
  const newest = (await device.engine.history()).versions[0]
  const restored = await device.engine.restoreVersion(newest.hash, { confirm: true })
  assert.equal(restored.ok, true)
  assert.deepEqual(restored.applied, [])
  assert.deepEqual(restored.removed, [])
  assert.equal(restored.message, 'this device already matches that version')
  const after = await device.engine.readState()
  assert.equal(after.rollbackPoints.length, before.rollbackPoints.length, 'a no-op restore adds no rollback point')
})

test('restoring a version removes a file the version does not carry', async (t) => {
  const { device } = await twoVersions(t, 'restore-delete')
  // The upload never deletes a synced file, so the workspace file is still here.
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), true)

  const newest = (await device.engine.history()).versions[0]
  const preview = await device.engine.restoreVersion(newest.hash, { dryRun: true })
  assert.deepEqual(preview.willDelete, ['pnpm-workspace.yaml'], 'the version does not carry the file')
  const restored = await device.engine.restoreVersion(newest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.deepEqual(restored.removed, ['pnpm-workspace.yaml'])
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false)
})

test('restoring a version that moves package files runs the install', async (t) => {
  const { root, remote } = await setup(t, 'restore-install')
  const device = await makeDevice(root, 'device-a', { deps: { 'dsh-context': '0.1.0' }, bundles: [] })
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'package.json', packageJson({ 'dsh-context': '0.2.0' }, []))
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  let installs = 0
  const restored = await device.engine.restoreVersion(oldest.hash, {
    confirm: true,
    installRunner: async () => {
      installs += 1
      return { ok: true }
    },
  })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(installs, 1, 'a restored package.json needs the profile install')
  assert.equal(JSON.parse(await readProfile(device, 'package.json')).dependencies['dsh-context'], '0.1.0')
})

test('a version that carries no configuration snapshot is refused', async (t) => {
  const { device } = await twoVersions(t, 'restore-empty-version')
  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'rm', '-rq', '.'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'an empty tree'], { stdio: 'ignore' })
  const empty = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const before = await readProfile(device, 'cordis.patch.yml')

  const refused = await device.engine.restoreVersion(empty, { confirm: true })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'no-snapshot')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused restore writes nothing')
})

test('a restore refuses a version outside the branch history and an unknown hash', async (t) => {
  const { device } = await twoVersions(t, 'restore-guard')
  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'side'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'a side branch version'], { stdio: 'ignore' })
  const sideHash = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['-C', repo, 'checkout', '-q', 'main'], { stdio: 'ignore' })

  const before = await readProfile(device, 'cordis.patch.yml')
  const outside = await device.engine.restoreVersion(sideHash, { confirm: true })
  assert.equal(outside.ok, false)
  assert.equal(outside.blocked, 'not-in-history')
  assert.match(outside.message, /download the branch/)

  const unknown = await device.engine.restoreVersion('0123456789abcdef0123456789abcdef01234567', { confirm: true })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.blocked, 'unknown-version')

  const missing = await device.engine.restoreVersion('', { confirm: true })
  assert.equal(missing.blocked, 'unknown-version')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused restore leaves the profile alone')
})

test('a restore brings back a plugin data file the version carried', async (t) => {
  const { root, remote } = await setup(t, 'restore-data-file')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  await writeData(device, 'storages/workspace.json', '{"version":1}\n')
  assert.equal((await device.engine.push()).ok, true)
  await writeData(device, 'storages/workspace.json', '{"version":2}\n')
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.deepEqual(preview.willWrite, ['storages/workspace.json'])

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.match(await readData(device, 'storages/workspace.json'), /"version":1/)
  assert.equal(restored.applied[0].kind, 'data')
})

test('a restore mirrors a directory version and reports the edits it would replace', async (t) => {
  const { root, remote } = await setup(t, 'restore-data-directory')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/dsh-context'] })
  await writeData(device, 'storages/dsh-context/price-book.v1.json', '{"price":1}\n')
  assert.equal((await device.engine.push()).ok, true)
  await writeData(device, 'storages/dsh-context/recoms.v1.json', '{"recoms":[]}\n')
  await rm(homePath(device, 'storages/dsh-context/price-book.v1.json'))
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  await writeData(device, 'storages/dsh-context/recoms.v1.json', '{"recoms":["local-edit"]}\n')
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.deepEqual(preview.drift.map((row) => row.file), ['storages/dsh-context'], 'the local edit is reported')

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.match(await readData(device, 'storages/dsh-context/price-book.v1.json'), /price/)
  await assert.rejects(
    () => readData(device, 'storages/dsh-context/recoms.v1.json'),
    'a file the version does not carry is removed inside the mirrored directory',
  )
  assert.match(await readData(device, 'storages/dsh-context/price-book.v1.json'), /price/, 'the older directory content is back')
})
