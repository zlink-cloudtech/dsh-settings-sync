import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote, makeRemoteWithCommit, syncRepoDir } from '../support/remote.js'

async function setup(t) {
  const root = await makeRoot('engine-unrelated')
  t.after(() => cleanupRoot(root, t))
  return root
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
}

/**
 * A remote that already carries several versions, uploaded by another device.
 * Its history shares no commit with anything a fresh device has made.
 */
async function remoteWithVersions(root, count = 3) {
  const remote = await makeBareRemote(root, 'team.git')
  const owner = await makeDevice(root, 'owner', { patch: PATCH_B, deps: {}, bundles: [] })
  await owner.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await owner.engine.push()).ok, true)
  for (let index = 1; index < count; index += 1) {
    await writeProfile(owner, 'cordis.patch.yml', `# owner edit ${index}\n`)
    assert.equal((await owner.engine.push()).ok, true)
  }
  return { remote, owner }
}

/** A device whose sync mirror was built against another repository before it was pointed at `remote`. */
async function deviceWithForeignMirror(root, remote) {
  const device = await makeDevice(root, 'device-a')
  const earlier = await makeBareRemote(root, 'earlier.git')
  await device.engine.saveConfig({ repoUrl: earlier, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true, 'the device syncs against its first repository')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  return device
}

test('a download adopts a remote whose history shares nothing with the local mirror', async (t) => {
  const root = await setup(t)
  const { remote, owner } = await remoteWithVersions(root)
  const device = await deviceWithForeignMirror(root, remote)
  const repo = syncRepoDir(device)
  const previous = git(repo, ['rev-parse', 'HEAD'])

  const preview = await device.engine.pull({ dryRun: true })
  assert.equal(preview.ok, true, preview.message)
  assert.notEqual(preview.message, 'already up to date', 'a remote that was never merged is not up to date')
  assert.match(preview.willWrite.join(','), /cordis\.patch\.yml/)

  const applied = await device.engine.pull({})
  assert.equal(applied.ok, true, applied.message)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), await readProfile(owner, 'cordis.patch.yml'), 'the profile now carries the remote configuration')
  assert.equal(git(repo, ['rev-parse', 'HEAD']), git(repo, ['rev-parse', 'origin/main']), 'the mirror sits on the remote tip')
  assert.equal(git(repo, ['status', '--porcelain']), '', 'the mirror is left clean')
  assert.match(git(repo, ['branch', '--list', 'superseded/*']), /superseded\/main-/, 'the earlier local history stays reachable')
  assert.equal(git(repo, ['rev-parse', git(repo, ['branch', '--list', 'superseded/*', '--format=%(refname:short)'])]), previous)
})

test('the version history lists every remote version after adopting an unrelated remote', async (t) => {
  const root = await setup(t)
  const { remote } = await remoteWithVersions(root, 4)
  const device = await deviceWithForeignMirror(root, remote)
  assert.equal((await device.engine.pull({})).ok, true)

  const history = await device.engine.history({})
  assert.equal(history.ok, true, history.message)
  assert.equal(history.versions.length, 4, 'the history shows the remote versions, not the one local commit')
  assert.equal(history.versions.every((row) => /^sync: /.test(row.subject)), true)
})

test('an archive restore after a download of an unrelated remote shows real changes', async (t) => {
  const root = await setup(t)
  const { remote } = await remoteWithVersions(root)
  const device = await deviceWithForeignMirror(root, remote)

  const exported = await device.engine.exportArchive()
  assert.equal(exported.ok, true, exported.message)
  const before = await readProfile(device, 'cordis.patch.yml')
  assert.equal(before, PATCH_A)

  const download = await device.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.notEqual(await readProfile(device, 'cordis.patch.yml'), before, 'the download replaced the local patch layer')

  const preview = await device.engine.restoreArchive(exported.id, { dryRun: true })
  assert.equal(preview.ok, true, preview.message)
  assert.notEqual(preview.message, 'this device already matches that archive')
  assert.match(preview.willWrite.join(','), /cordis\.patch\.yml/, 'the archive differs from what the download left')

  const restored = await device.engine.restoreArchive(exported.id, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'the archive brings the earlier configuration back')
  const status = await device.engine.status()
  assert.equal(status.rollback?.action, 'pull', 'the download is still on the remote rollback stack')
  assert.equal(status.archive.rollback.action, 'restoreArchive')
})

test('a remote with commits but no configuration never replaces the local mirror history', async (t) => {
  const root = await setup(t)
  const unrelated = await makeRemoteWithCommit(root, 'unrelated.git', 'main')
  const device = await deviceWithForeignMirror(root, unrelated)
  const repo = syncRepoDir(device)
  const before = git(repo, ['rev-parse', 'HEAD'])

  await device.engine.pull({})
  assert.equal(git(repo, ['rev-parse', 'HEAD']), before, 'a repository without a snapshot is not adopted')
  assert.equal(git(repo, ['branch', '--list', 'superseded/*']), '', 'nothing was superseded')
})

test('a download whose merge fails says so instead of reporting an up to date repository', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  assert.equal((await deviceB.engine.pull({})).ok, true)

  // B edits a file and commits locally without pushing; A deletes the same file upstream.
  await writeProfile(deviceB, 'pnpm-workspace.yaml', 'packages:\n  - tools\n')
  assert.equal((await deviceB.engine.push({ tryPush: false })).ok, true)
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml', { message: 'drop the workspace file' })
  const repo = syncRepoDir(deviceB)
  const before = git(repo, ['rev-parse', 'HEAD'])

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, false, 'a merge the engine cannot finish is not "already up to date"')
  assert.notEqual(download.message, 'already up to date')
  assert.equal(download.blocked, 'merge-failed')
  assert.match(download.conflicts.join('\n'), /pnpm-workspace\.yaml/)
  assert.equal(git(repo, ['rev-parse', 'HEAD']), before, 'the local mirror is left where it was')
  assert.equal(git(repo, ['status', '--porcelain']), '', 'no half-finished merge stays in the mirror')
})

/** A remote with one environment channel another device uploaded to, three versions deep. */
async function remoteWithEnvironment(root) {
  const remote = await makeBareRemote(root, 'envs.git')
  const owner = await makeDevice(root, 'owner', { patch: PATCH_B, deps: {}, bundles: [] })
  await owner.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const created = await owner.engine.createEnvironment({ name: '个人开发' })
  assert.equal(created.ok, true, created.message)
  assert.equal((await owner.engine.switchEnvironment({ id: created.environment.id })).ok, true)
  for (let index = 0; index < 3; index += 1) {
    await writeProfile(owner, 'cordis.patch.yml', `# dev edit ${index}\n`)
    assert.equal((await owner.engine.push()).ok, true)
  }
  return { remote, branch: created.environment.branch }
}

test('the version history of a joined environment lists the remote versions before any download', async (t) => {
  const root = await setup(t)
  const { remote, branch } = await remoteWithEnvironment(root)
  const device = await makeDevice(root, 'device-b')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.joinEnvironment({ branch })).ok, true)
  const switched = await device.engine.switchEnvironment({ id: branch })
  assert.equal(switched.ok, true, switched.message)

  const history = await device.engine.history({})
  assert.equal(history.ok, true, history.message)
  assert.equal(history.versions.length, 3, 'the environment shows its remote versions without a download first')
  const status = await device.engine.status()
  assert.equal(status.hasSnapshot, true, 'the status knows the environment carries a snapshot')
})

test('the version history reads the mirror when the remote cannot be reached', async (t) => {
  const root = await setup(t)
  const { remote, branch } = await remoteWithEnvironment(root)
  const device = await makeDevice(root, 'device-b')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await device.engine.joinEnvironment({ branch })
  assert.equal((await device.engine.switchEnvironment({ id: branch })).ok, true)
  assert.equal((await device.engine.history({})).versions.length, 3)

  await device.engine.saveConfig({ repoUrl: path.join(root, 'gone.git'), branch: 'main' })
  const offline = await device.engine.history({})
  assert.equal(offline.ok, true, 'an unreachable remote does not break the history')
  assert.equal(offline.versions.length, 3, 'the versions this device already fetched stay listed')
})
