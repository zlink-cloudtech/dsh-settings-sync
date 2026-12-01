import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B, packageJson } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import {
  makeBareRemote,
  makeRemoteWithCommit,
  remoteHeads,
  remoteBranchExists,
  remoteShow,
  syncRepoDir,
} from '../support/remote.js'

async function setup(t, label = 'engine-push') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

test('an upload seeds an empty repository instead of failing on it', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const before = await deviceA.engine.status()
  assert.equal(before.hasSnapshot, false, 'an empty repository holds nothing to apply')
  assert.equal(before.ownConfig, undefined, 'status does not compare against a repository that has no snapshot')

  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.committed, true)
  assert.equal(upload.pushed, true)
  assert.equal(upload.seeded, true, 'the upload reports that it seeded the repository')
  assert.equal(upload.branch, 'main')
  assert.match(upload.notes.join('\n'), /seeded an empty repository/)

  assert.match(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /agent-default-model/)
  const manifest = JSON.parse(remoteShow(remote, 'main', 'manifest.json'))
  assert.equal(manifest.device, 'device-a')
  assert.equal(manifest.profile, 'web')
  assert.deepEqual(Object.keys(manifest.files).sort(), [
    'profiles/web/cordis.patch.yml',
    'profiles/web/package.json',
    'profiles/web/pnpm-lock.yaml',
    'profiles/web/pnpm-workspace.yaml',
  ])
  assert.match(manifest.files['profiles/web/cordis.patch.yml'].sha256, /^[0-9a-f]{16}$/)

  const after = await deviceA.engine.status()
  assert.equal(after.hasSnapshot, true)

  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_A)
})

test('a second upload to the seeded repository is an ordinary update', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).seeded, true)

  await writeProfile(device, 'cordis.patch.yml', `${PATCH_A}- id: after-seed\n  config:\n    on: true\n`)
  const second = await device.engine.push()
  assert.equal(second.ok, true, second.message)
  assert.equal(second.seeded, false, 'only the first upload seeds the repository')
  assert.equal(second.pushed, true)
  assert.match(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /after-seed/)
})

test('an upload creates the configured branch when the remote carries another one', async (t) => {
  const root = await setup(t)
  const remote = await makeRemoteWithCommit(root, 'remote.git', 'master')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const upload = await device.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.pushed, true)
  assert.equal(upload.seeded, false, 'the repository was not empty, only missing this branch')
  assert.match(upload.notes.join('\n'), /origin\/main does not exist yet/)
  assert.deepEqual(remoteHeads(remote), ['main', 'master'], 'the new branch joins the one that was there')
})

test('an unreachable remote reports the reason instead of a destination', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: `${root}/missing.git`, branch: 'main' })

  await assert.rejects(device.engine.push(), (error) => {
    assert.match(error.message, /could not read origin\/main/)
    assert.match(error.message, /does not appear to be a git repository/)
    return true
  })
})

test('a repository with commits but no configuration is reported, never replaced', async (t) => {
  const root = await setup(t)
  const firstRemote = await makeBareRemote(root)
  const unrelated = await makeRemoteWithCommit(root, 'unrelated.git', 'main')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: firstRemote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  // The same device now points at a repository whose history is unrelated.
  await device.engine.saveConfig({ repoUrl: unrelated, branch: 'main' })
  const upload = await device.engine.push()
  assert.equal(upload.ok, false)
  assert.doesNotMatch(String(upload.message), /push failed: To /, 'the message is the reason, not the remote URL')
  assert.match(String(upload.message), /\[rejected\]|non-fast-forward|fetch first/i)
  assert.match(upload.notes.join('\n'), /no configuration snapshot/)

  const log = execFileSync('git', ['--git-dir', unrelated, 'log', '--format=%s', 'main'], { encoding: 'utf8' })
  assert.doesNotMatch(log, /sync:/, 'the unrelated repository keeps its own history')
})

test('uploading before downloading never reverts the repository', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await deviceA.engine.push()
  const upload = await deviceB.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.skipped.length, 4, 'every file the repository already owns is skipped')
  assert.match(String(upload.message), /download it first/)
  assert.match(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /agent-default-model/,
    'the repository keeps device A configuration')
  assert.doesNotMatch(await readProfile(deviceB, 'cordis.patch.yml'), /agent-default-model/,
    'and device B is left alone until it downloads')
})

test('upload keeps a remote-only edit that this device never touched', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // A adds a bundle; B edits an unrelated file and uploads without downloading.
  await writeProfile(
    deviceA,
    'package.json',
    packageJson({ 'dsh-context': '0.87.2' }, ['@deepseek-ai/dsh-base', 'dsh-ssh']),
  )
  await deviceA.engine.push()
  await writeProfile(deviceB, 'cordis.patch.yml', `${PATCH_A}# touched on B\n`)
  const upload = await deviceB.engine.push()
  assert.equal(upload.ok, true, upload.message)

  const after = await deviceA.engine.pull({ force: true })
  assert.equal(after.ok, true, after.message)
  assert.match(await readProfile(deviceA, 'cordis.patch.yml'), /touched on B/)
  const bundles = JSON.parse(await readProfile(deviceA, 'package.json')).dsh.profile.bundles
  assert.deepEqual(bundles, ['@deepseek-ai/dsh-base', 'dsh-ssh'], 'the bundle A added is not reverted by B')
})

test('a conflicting local edit is reported and pushed without markers', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  await writeProfile(deviceA, 'cordis.patch.yml', PATCH_A.replace('magpie', 'magpie-a'))
  await deviceA.engine.push()
  await writeProfile(deviceB, 'cordis.patch.yml', PATCH_A.replace('magpie', 'magpie-b'))
  const uploadB = await deviceB.engine.push()

  assert.equal(uploadB.ok, true, uploadB.message)
  assert.equal(uploadB.conflicts.length, 1, 'the same row changed on both sides is reported')
  assert.match(uploadB.conflicts[0], /agent-default-model/)
  const stored = remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml')
  assert.match(stored, /magpie-b/, 'the local edit is what this device publishes')
  assert.doesNotMatch(stored, /<<<<<<<|>>>>>>>/)
})

test('a credential-shaped value blocks the commit and leaves the worktree clean', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await writeProfile(
    deviceA,
    'cordis.patch.yml',
    `${PATCH_A}    headers:\n      Authorization: "Bearer ${'k'.repeat(24)}"\n`,
  )

  const result = await deviceA.engine.push()
  assert.equal(result.ok, false)
  assert.equal(result.blocked, 'secrets')
  assert.equal(result.findings.length >= 1, true)
  const status = execFileSync('git', ['-C', syncRepoDir(deviceA), 'status', '--porcelain'], { encoding: 'utf8' })
  assert.equal(status.trim(), '', 'the refused snapshot is discarded instead of blocking the next upload')
  assert.equal(remoteBranchExists(remote, 'main'), false, 'nothing reached the remote')
})

test('an upload can commit locally without pushing yet', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const local = await device.engine.push({ tryPush: false })
  assert.equal(local.ok, true, local.message)
  assert.equal(local.committed, true)
  assert.equal(local.pushed, false)
  assert.deepEqual(remoteHeads(remote), [], 'the remote is untouched')

  const pushed = await device.engine.push()
  assert.equal(pushed.pushed, true)
  assert.ok(remoteBranchExists(remote, 'main'))
})
