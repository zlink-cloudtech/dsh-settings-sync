import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B } from '../support/fixtures.js'
import { makeDevice, readProfile, readStateFile, writeProfile, writeStateFile } from '../support/profile.js'
import { makeBareRemote, remoteBranchExists, remoteHeads, remoteShow } from '../support/remote.js'

async function setup(t, label = 'engine-environments') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/**
 * Create an environment and make it current.
 *
 * Creating only registers the channel; the page asks before switching, and so
 * does every test that then uploads or reads through the new environment.
 */
async function createCurrent(device, options) {
  const created = await device.engine.createEnvironment(options)
  if (created.ok !== true) return created
  const switched = await device.engine.switchEnvironment({ id: created.environment.id })
  assert.equal(switched.ok, true, switched.message)
  return { ...created, environment: switched.environment, environments: switched.environments }
}

test('creating an environment registers it, and switching to it is a separate step', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const created = await device.engine.createEnvironment({ name: '公司' })
  assert.equal(created.ok, true, created.message)
  assert.equal(created.environment.name, '公司')
  assert.equal(created.environment.branch, created.branch)
  assert.match(created.branch, /^env\//, 'a new environment lives in the reserved namespace')
  assert.equal(created.environment.current, false, 'creating does not select the new environment')
  assert.equal((await device.engine.status()).environment.id, 'main', 'the reader stays on the channel they were using')

  const switched = await device.engine.switchEnvironment({ id: created.environment.id })
  assert.equal(switched.ok, true, switched.message)

  const status = await device.engine.status()
  assert.equal(status.environment.id, created.environment.id, 'the selected environment is the one the reader asked for')
  assert.deepEqual(status.environments.map((entry) => entry.id).sort(), ['main', created.branch].sort())
  assert.equal(status.branch, created.branch)

  const duplicate = await createCurrent(device, { name: '公司' })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.blocked, 'name-conflict')
  assert.match(duplicate.message, /公司/, 'the refusal names the environment that already exists')

  await writeProfile(device, 'cordis.patch.yml', `${PATCH_A}- id: company-only\n  config:\n    on: true\n`)
  const upload = await device.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.environment.name, '公司')
  assert.equal(upload.branch, created.branch)
  assert.match(remoteShow(remote, created.branch, 'profiles/web/cordis.patch.yml'), /company-only/)
  assert.doesNotMatch(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /company-only/, 'the other channel is untouched')
  const manifest = JSON.parse(remoteShow(remote, created.branch, 'manifest.json'))
  assert.equal(manifest.environment.name, '公司', 'the snapshot publishes the display name for discovery')
  assert.equal(manifest.environment.branch, created.branch)
  assert.deepEqual(remoteHeads(remote), ['main', created.branch].sort())
})

test('a second device discovers the named environment and applies only its snapshot', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)

  const work = await createCurrent(deviceA, { name: '公司' })
  await writeProfile(deviceA, 'cordis.patch.yml', `${PATCH_A}- id: company-only\n  config:\n    on: true\n`)
  assert.equal((await deviceA.engine.push()).ok, true)

  const discovered = await deviceB.engine.discoverEnvironments()
  assert.equal(discovered.ok, true, discovered.message)
  const entry = discovered.environments.find((row) => row.branch === work.branch)
  assert.ok(entry, 'the other device finds the environment branch')
  assert.equal(entry.name, '公司', 'the list carries the display name, not only the branch')
  assert.equal(entry.known, false)
  const inherited = discovered.environments.find((row) => row.branch === 'main')
  assert.ok(inherited)
  assert.equal(inherited.known, true, 'the channel this device already has is marked as known')

  const joined = await deviceB.engine.joinEnvironment({ branch: work.branch })
  assert.equal(joined.ok, true, joined.message)
  assert.equal(joined.environment.name, '公司')
  assert.equal(joined.environment.current, false, 'joining adds the channel without selecting it')
  assert.equal((await deviceB.engine.status()).environment.id, 'main', 'the reader stays on the channel they were using')
  const switched = await deviceB.engine.switchEnvironment({ id: work.branch })
  assert.equal(switched.ok, true, switched.message)
  assert.equal((await deviceB.engine.status()).environment.id, work.branch)

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.pending.map((row) => row.file), ['cordis.patch.yml'], 'only this channel differs')

  const applied = await deviceB.engine.pull({})
  assert.equal(applied.ok, true, applied.message)
  assert.equal(applied.restartRequired, true)
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /company-only/)

  const history = await deviceB.engine.history({ limit: 10 })
  assert.equal(history.ok, true)
  assert.equal(history.environment.name, '公司')
  assert.equal(history.versions.length, 1)
})

test('an upload in one environment never changes another environment branch', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  await writeProfile(device, 'cordis.patch.yml', '[]\n- id: company-only\n')
  assert.equal((await device.engine.push()).ok, true)

  const home = await createCurrent(device, { name: '家里' })
  assert.equal(home.ok, true, home.message)
  await writeProfile(device, 'cordis.patch.yml', '[]\n- id: home-only\n')
  assert.equal((await device.engine.push()).ok, true)

  assert.match(remoteShow(remote, home.branch, 'profiles/web/cordis.patch.yml'), /home-only/)
  assert.doesNotMatch(remoteShow(remote, work.branch, 'profiles/web/cordis.patch.yml'), /home-only/)
  assert.match(remoteShow(remote, work.branch, 'profiles/web/cordis.patch.yml'), /company-only/, 'the company channel keeps its own snapshot')
})

test('switching with unuploaded changes asks first and can upload them before switching', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  assert.equal(work.ok, true, work.message)

  const back = await device.engine.switchEnvironment({ id: 'main' })
  assert.equal(back.ok, true, 'a channel with no snapshot can be left freely')

  await writeProfile(device, 'cordis.patch.yml', '[]\n- id: waiting\n')
  const refused = await device.engine.switchEnvironment({ id: work.branch })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'unsynced')
  assert.deepEqual(refused.pending.map((row) => row.file), ['cordis.patch.yml'])
  assert.equal((await device.engine.status()).environment.id, 'main', 'a refused switch keeps the current channel')
  assert.match(await readProfile(device, 'cordis.patch.yml'), /waiting/, 'the refusal deletes nothing')

  const uploaded = await device.engine.switchEnvironment({ id: work.branch, onUnsynced: 'upload' })
  assert.equal(uploaded.ok, true, uploaded.message)
  assert.equal((await device.engine.status()).environment.id, work.branch)
  assert.match(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /waiting/, 'the outgoing edits were uploaded first')

  const discarded = await device.engine.switchEnvironment({ id: 'main', onUnsynced: 'discard' })
  assert.equal(discarded.ok, true, discarded.message)
  assert.equal((await device.engine.status()).environment.id, 'main')

  // A lockfile rewritten by the last install is not unsynced work.
  await writeProfile(device, 'pnpm-lock.yaml', 'lockfileVersion: 9\n# rewritten by an install\n')
  const installManaged = await device.engine.switchEnvironment({ id: work.branch })
  assert.equal(installManaged.ok, true, installManaged.message)
})

test('deleting the current environment returns to the unselected state and keeps the remote branch', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  assert.equal((await device.engine.push()).ok, true)

  const unconfirmed = await device.engine.deleteEnvironment({ id: work.environment.id })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.blocked, 'confirm', 'removing an environment needs a second confirmation')

  const deleted = await device.engine.deleteEnvironment({ id: work.environment.id, confirm: true })
  assert.equal(deleted.ok, true, deleted.message)
  assert.equal(deleted.currentEnvironment, null)
  assert.equal(deleted.remoteDeleted, false)
  assert.equal(remoteBranchExists(remote, work.branch), true, 'the remote branch is kept unless explicitly deleted')

  const status = await device.engine.status()
  assert.equal(status.environment, null)
  const before = await readProfile(device, 'cordis.patch.yml')
  for (const result of [
    await device.engine.push(),
    await device.engine.pull({}),
    await device.engine.history({}),
    await device.engine.versionDiff('HEAD'),
    await device.engine.rollback(),
  ]) {
    assert.equal(result.ok, false)
    assert.equal(result.blocked, 'no-environment', result.message)
  }
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refusal writes nothing')

  const other = await createCurrent(device, { name: '家里' })
  assert.equal(other.ok, true, other.message)
  assert.equal((await device.engine.push()).ok, true)
  const removed = await device.engine.deleteEnvironment({ id: other.environment.id, confirm: true, deleteRemote: true })
  assert.equal(removed.ok, true, removed.message)
  assert.equal(removed.remoteDeleted, true)
  assert.equal(remoteBranchExists(remote, other.branch), false, 'the optional second confirmation deletes the remote branch')

  // Removing the inherited environment also removes its worktree; status must
  // still answer instead of failing on the missing directory.
  const last = await device.engine.deleteEnvironment({ id: 'main', confirm: true })
  assert.equal(last.ok, true, last.message)
  const empty = await device.engine.status()
  assert.equal(empty.ok, true, empty.message)
  assert.equal(empty.environment, null)
  assert.deepEqual(empty.environments, [])
})

test('a remote-only channel is deleted from the remote only after its own confirmation', async (t) => {
  const root = await setup(t, 'engine-remote-delete')
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  const work = await createCurrent(deviceA, { name: '公司' })
  assert.equal((await deviceA.engine.push()).ok, true)

  const discovered = await deviceB.engine.discoverEnvironments()
  const entry = discovered.environments.find((row) => row.branch === work.branch)
  assert.ok(entry, 'the other device sees the channel it has not joined')
  assert.equal(entry.known, false)

  const unconfirmed = await deviceB.engine.deleteRemoteEnvironment({ branch: work.branch })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.blocked, 'confirm', 'deleting a branch this device never had still asks again')
  assert.equal(remoteBranchExists(remote, work.branch), true, 'the unconfirmed call deletes nothing')

  const local = await deviceB.engine.deleteRemoteEnvironment({ branch: 'main', confirm: true })
  assert.equal(local.ok, false)
  assert.equal(local.blocked, 'known-environment', 'a channel on this device is removed through its own path')
  assert.equal(remoteBranchExists(remote, 'main'), true)

  const deleted = await deviceB.engine.deleteRemoteEnvironment({ branch: work.branch, confirm: true })
  assert.equal(deleted.ok, true, deleted.message)
  assert.equal(deleted.remoteDeleted, true)
  assert.equal(remoteBranchExists(remote, work.branch), false, 'the confirmation deletes the remote branch')
  assert.deepEqual(remoteHeads(remote), ['main'], 'the other channel is untouched')

  const after = await deviceB.engine.status()
  assert.deepEqual(after.environments.map((row) => row.id), ['main'], 'the other device keeps its own environments')
  const rediscovered = await deviceB.engine.discoverEnvironments()
  assert.deepEqual(rediscovered.environments.map((row) => row.branch), ['main'], 'the deleted channel is gone from the list')
})

test('a configured branch from before environments keeps working as the default environment', async (t) => {
  for (const branch of ['main', 'master', 'feature/home']) {
    const label = branch.replace(/[^a-z]+/g, '-')
    const root = await setup(t, `legacy-${label}`)
    const remote = await makeBareRemote(root, 'remote.git', branch)
    const device = await makeDevice(root, `device-${label}`)
    await mkdir(path.join(device.home, 'settings-sync'), { recursive: true })
    await writeStateFile(device.home, {
      schemaVersion: 1,
      deviceId: 'legacy-device',
      config: {
        repoUrl: remote,
        branch,
        autoPush: false,
        autoPull: true,
        uploadIntervalValue: 1,
        uploadIntervalUnit: 'hour',
        dataPaths: ['storages/workspace.json'],
      },
      lastApplied: {},
      lastRun: null,
      rollbackPoints: [],
      pendingUploadAt: null,
    })

    const status = await device.engine.status()
    assert.equal(status.ok, true)
    assert.equal(status.environment.branch, branch)
    assert.equal(status.environment.default, true)
    assert.equal(status.environment.name, '')
    assert.equal(status.config.branch, branch)

    const first = await device.engine.push()
    assert.equal(first.ok, true, first.message)
    assert.equal(first.branch, branch)
    await writeProfile(device, 'cordis.patch.yml', '[]\n- id: legacy-second\n')
    assert.equal((await device.engine.push()).ok, true)

    const history = await device.engine.history({ limit: 10 })
    assert.equal(history.ok, true)
    assert.equal(history.versions.length, 2)
    assert.equal(history.branch, branch)

    const reader = await makeDevice(root, `reader-${label}`, { patch: PATCH_B, deps: {}, bundles: [] })
    await reader.engine.saveConfig({ repoUrl: remote, branch })
    const preview = await reader.engine.pull({ dryRun: true })
    assert.equal(preview.ok, true, preview.message)
    assert.equal(preview.pending.length > 0, true)
  }
})

test('a new environment refuses a branch that the remote already carries', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  const created = await createCurrent(deviceB, { name: '公司' })
  assert.equal(created.ok, true, created.message)
  assert.equal((await deviceB.engine.push()).ok, true)

  const refused = await createCurrent(deviceA, { name: '公司' })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'branch-conflict')
  assert.equal(refused.branch, created.branch)
  assert.match(refused.message, /already has a branch/, 'the refusal names the conflicting branch')

  const current = (await deviceA.engine.status()).environment.id
  const joined = await deviceA.engine.joinEnvironment({ branch: created.branch })
  assert.equal(joined.ok, true, joined.message)
  const again = await deviceA.engine.joinEnvironment({ branch: created.branch })
  assert.equal(again.ok, true)
  assert.equal(again.alreadyKnown, true, 'a known branch is answered instead of being registered twice')
  const status = await deviceA.engine.status()
  assert.equal(status.environment.id, current, 'neither join call moves the current channel')
  const branches = status.environments.map((entry) => entry.branch)
  assert.equal(new Set(branches).size, branches.length, 'no branch is registered twice')
})

test('a join refuses a display name this device already uses', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  const a = await createCurrent(deviceA, { name: '公司' })
  assert.equal((await deviceA.engine.push()).ok, true)
  const b = await createCurrent(deviceB, { name: 'Home' })
  assert.equal(b.ok, true, b.message)
  const renamed = await deviceB.engine.renameEnvironment({ id: b.environment.id, name: '公司' })
  assert.equal(renamed.ok, true, renamed.message)

  const listed = await deviceB.engine.discoverEnvironments()
  assert.equal(listed.ok, true, listed.message)
  const clashing = listed.environments.find((row) => row.branch === a.branch)
  assert.ok(clashing, 'the clashing channel is still listed, so the reader can see it')
  assert.equal(clashing.known, false)
  assert.equal(clashing.nameConflict, true, 'the list says why that row cannot be joined')
  const owned = listed.environments.find((row) => row.branch === 'main')
  assert.ok(owned)
  assert.equal(owned.nameConflict, false, 'a channel this device already has is not also reported as a clash')

  const refused = await deviceB.engine.joinEnvironment({ branch: a.branch })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'name-conflict')
  assert.match(refused.message, /rename/, 'the reader is told how to resolve the clash')
})

test('plugin data paths and their contents are per environment', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })

  await device.engine.saveConfig({ dataPaths: ['storages/workspace.json', 'storages/work.json'] })
  const status = await device.engine.status()
  assert.deepEqual(status.config.dataPaths, ['storages/workspace.json', 'storages/work.json'], 'the new environment can carry its own data selection')

  await mkdir(path.join(device.home, 'storages'), { recursive: true })
  await writeFile(path.join(device.home, 'storages', 'work.json'), '{"work":true}\n', 'utf8')
  assert.equal((await device.engine.push()).ok, true)
  assert.match(remoteShow(remote, work.branch, 'profiles/web/data/storages/work.json'), /work/)

  const back = await device.engine.switchEnvironment({ id: 'main' })
  assert.equal(back.ok, true, back.message)
  const inherited = await device.engine.status()
  assert.deepEqual(inherited.config.dataPaths, ['storages/workspace.json'], 'the inherited environment keeps its own list')
})

test('history, anchors, and rollback points stay inside their environment', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  await writeProfile(deviceA, 'cordis.patch.yml', '[]\n- id: main-second\n')
  assert.equal((await deviceA.engine.push()).ok, true)

  const work = await createCurrent(deviceA, { name: '公司' })
  assert.equal(work.ok, true, work.message)
  assert.equal((await deviceA.engine.push()).ok, true)

  const workHistory = await deviceA.engine.history({ limit: 10 })
  assert.equal(workHistory.versions.length, 1)
  assert.equal((await deviceA.engine.switchEnvironment({ id: 'main' })).ok, true)
  const inheritedHistory = await deviceA.engine.history({ limit: 10 })
  assert.equal(inheritedHistory.versions.length, 2)

  const joined = await deviceB.engine.joinEnvironment({ branch: work.branch })
  assert.equal(joined.ok, true, joined.message)
  assert.equal((await deviceB.engine.switchEnvironment({ id: work.branch })).ok, true, 'the joined channel is switched to from the menu')
  assert.equal((await deviceB.engine.pull({ confirm: true })).ok, true, 'a joined environment is downloaded before it is edited')
  await writeProfile(deviceB, 'cordis.patch.yml', '[]\n- id: from-b\n')
  assert.equal((await deviceB.engine.push()).ok, true)

  assert.equal((await deviceA.engine.switchEnvironment({ id: work.branch, onUnsynced: 'discard' })).ok, true)
  const applied = await deviceA.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.match(await readProfile(deviceA, 'cordis.patch.yml'), /from-b/)

  const state = await readStateFile(deviceA.home)
  assert.equal(state.environmentState[work.branch].rollbackPoints.length, 1)
  assert.equal(state.environmentState[work.branch].rollbackPoints[0].environment.id, work.branch, 'the backup records its environment')
  assert.equal((state.environmentState.main.rollbackPoints ?? []).length, 0, 'the other environment has no rollback point')
  assert.notDeepEqual(state.environmentState.main.lastApplied, state.environmentState[work.branch].lastApplied, 'each channel keeps its own anchors')

  assert.equal((await deviceA.engine.switchEnvironment({ id: 'main', onUnsynced: 'discard' })).ok, true)
  const noPoint = await deviceA.engine.rollback()
  assert.equal(noPoint.ok, false)
  assert.equal(noPoint.blocked, 'nothing-to-roll-back', 'a rollback in another environment finds no point of its own')
  assert.equal((await deviceA.engine.status()).rollback, undefined)

  assert.equal((await deviceA.engine.switchEnvironment({ id: work.branch, onUnsynced: 'discard' })).ok, true)
  const rolled = await deviceA.engine.rollback()
  assert.equal(rolled.ok, true, rolled.message)
  assert.equal(rolled.environment.name, '公司')
  assert.doesNotMatch(await readProfile(deviceA, 'cordis.patch.yml'), /from-b/, 'the download was undone')
})

test('a rollback point recorded for another environment is refused', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  assert.equal(work.ok, true, work.message)
  await writeStateFile(device.home, {
    rollbackPoints: [{
      id: 'foreign-point',
      dir: path.join(device.home, 'settings-sync', 'backups', 'foreign-point'),
      createdAt: new Date().toISOString(),
      action: 'pull',
      environment: { id: 'env/other', name: 'Other', branch: 'env/other', createdAt: null, builtin: false },
      files: [],
      data: [],
    }],
  })
  const before = await readProfile(device, 'cordis.patch.yml')
  const refused = await device.engine.rollback()
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'environment-mismatch')
  assert.match(refused.message, /another environment/)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused rollback writes nothing')
})

test('switching clears the waiting upload of both environments', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  assert.equal((await device.engine.push()).ok, true)

  await writeStateFile(device.home, { pendingUploadAt: new Date().toISOString() })
  assert.notEqual((await device.engine.readState()).pendingUploadAt, null)
  assert.equal((await device.engine.switchEnvironment({ id: 'main' })).ok, true)
  assert.equal((await device.engine.readState()).pendingUploadAt, null, 'the new channel inherits no deadline')
  const state = await readStateFile(device.home)
  assert.equal(state.environmentState[work.branch].pendingUploadAt, null, 'the channel left behind has no deadline either')
})

test('renaming an environment changes only its display name and the published manifest', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const work = await createCurrent(device, { name: '公司' })
  assert.equal(work.ok, true, work.message)
  assert.equal((await device.engine.push()).ok, true)

  const renamed = await device.engine.renameEnvironment({ id: work.environment.id, name: '公司总部' })
  assert.equal(renamed.ok, true, renamed.message)
  assert.equal(renamed.environment.name, '公司总部')
  assert.equal(renamed.environment.branch, work.branch, 'the branch and its history do not move')
  const status = await device.engine.status()
  assert.equal(status.environment.name, '公司总部')
  const historyAfter = await device.engine.history({ limit: 10 })
  assert.equal(historyAfter.versions.length, 1)

  assert.equal((await device.engine.push()).ok, true)
  const manifest = JSON.parse(remoteShow(remote, work.branch, 'manifest.json'))
  assert.equal(manifest.environment.name, '公司总部', 'the next upload publishes the new name for discovery')
  assert.deepEqual(remoteHeads(remote), ['main', work.branch].sort())

  const clash = await device.engine.renameEnvironment({ id: work.environment.id, name: '公司总部  ' })
  assert.equal(clash.ok, true, 'renaming to the same name is not a conflict')
})

test('a branch the reader names is used verbatim and seeded by the first upload', async (t) => {
  const root = await setup(t, 'engine-named-branch')
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const created = await createCurrent(device, { name: 'Work', branch: '  team/work  ' })
  assert.equal(created.ok, true, created.message)
  assert.equal(created.branch, 'team/work', 'the branch is the one that was typed, not a derived one')
  assert.equal(created.environment.id, 'team/work', 'the identifier is the branch, so ordinary git commands address the channel')
  assert.equal(created.environment.name, 'Work')
  assert.deepEqual(remoteHeads(remote), ['main'], 'a branch appears on the remote only on the first upload')

  const status = await device.engine.status()
  assert.equal(status.branch, 'team/work', 'the new channel is current')
  const upload = await device.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.deepEqual(remoteHeads(remote), ['main', 'team/work'].sort())
  const manifest = JSON.parse(remoteShow(remote, 'team/work', 'manifest.json'))
  assert.equal(manifest.environment.name, 'Work')
  assert.equal(manifest.environment.branch, 'team/work')
})

test('a branch name git cannot check out is refused and nothing is registered', async (t) => {
  const root = await setup(t, 'engine-invalid-branch')
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const refused = await createCurrent(device, { name: 'Work', branch: 'work lab' })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'invalid-branch', 'an unusable ref is its own refusal, not a conflict')
  assert.match(refused.message, /work lab/)
  const status = await device.engine.status()
  assert.deepEqual(status.environments.map((entry) => entry.id), ['main'], 'a refused creation registers no environment')
  assert.equal(status.environment.id, 'main', 'and it leaves the current environment alone')
})

test('a named branch that another environment owns is refused with the conflicting branch', async (t) => {
  const root = await setup(t, 'engine-branch-conflict')
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const work = await createCurrent(device, { name: 'Work' })
  assert.equal(work.ok, true, work.message)

  const taken = await createCurrent(device, { name: 'Home', branch: work.branch })
  assert.equal(taken.ok, false)
  assert.equal(taken.blocked, 'branch-conflict')
  assert.equal(taken.branch, work.branch, 'the refusal names the branch that is already taken')
  const status = await device.engine.status()
  assert.deepEqual(status.environments.map((entry) => entry.name).sort(), ['', 'Work'].sort())
})

test('a named branch that this device already has is refused instead of reused', async (t) => {
  const root = await setup(t, 'engine-local-branch')
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const refused = await createCurrent(device, { name: 'Main copy', branch: 'main' })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'branch-conflict')
  assert.match(refused.message, /main/, 'the reader is told which branch already exists')
  assert.deepEqual((await device.engine.status()).environments.map((entry) => entry.id), ['main'])
})

test('discovery ignores a remote branch that carries no snapshot of this profile', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const seed = path.join(root, 'unrelated-seed')
  await mkdir(seed, { recursive: true })
  await writeFile(path.join(seed, 'README.md'), 'not a configuration snapshot\n', 'utf8')
  execFileSync('git', ['init', '-q', '--initial-branch=unrelated', seed], { stdio: 'ignore' })
  execFileSync('git', ['-C', seed, 'add', '.'])
  execFileSync('git', ['-C', seed, 'commit', '-q', '-m', 'unrelated commit'])
  execFileSync('git', ['-C', seed, 'push', '-q', remote, 'unrelated'])

  const discovered = await device.engine.discoverEnvironments()
  assert.equal(discovered.ok, true, discovered.message)
  assert.deepEqual(discovered.environments.map((entry) => entry.branch), ['main'], 'only a branch with profiles/web/package.json is a channel')
})

test('discovery reports the versions each environment would upload and download', async (t) => {
  const root = await setup(t, 'engine-discovery-counts')
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceA.engine.push()).ok, true)
  const work = await createCurrent(deviceA, { name: '公司' })
  assert.equal((await deviceA.engine.push()).ok, true)

  const findRow = async (device) => {
    const discovered = await device.engine.discoverEnvironments()
    assert.equal(discovered.ok, true, discovered.message)
    const row = discovered.environments.find((entry) => entry.branch === work.branch)
    assert.ok(row, 'the channel is listed')
    return row
  }

  // Not joined and never fetched: everything on the remote is still to download.
  const unjoined = await findRow(deviceB)
  assert.equal(unjoined.known, false)
  assert.equal(unjoined.ahead, 0)
  assert.ok(unjoined.behind > 0, 'a channel never fetched has remote versions to download')

  // Joined but not downloaded: there is still no local branch.
  assert.equal((await deviceB.engine.joinEnvironment({ branch: work.branch })).ok, true)
  const joined = await findRow(deviceB)
  assert.equal(joined.known, true)
  assert.equal(joined.ahead, 0)
  assert.equal(joined.behind, unjoined.behind, 'joining alone downloads nothing')

  assert.equal((await deviceB.engine.switchEnvironment({ id: work.branch })).ok, true)
  assert.equal((await deviceB.engine.pull({ confirm: true })).ok, true)
  const settled = await findRow(deviceB)
  assert.deepEqual([settled.ahead, settled.behind], [0, 0], 'a fresh download matches the remote branch')

  // A local commit that was never pushed is a version waiting to upload.
  await writeProfile(deviceB, 'cordis.patch.yml', PATCH_A + '# local only\n')
  assert.equal((await deviceB.engine.push({ tryPush: false })).ok, true)
  const ahead = await findRow(deviceB)
  assert.equal(ahead.ahead, 1, 'the unpushed commit counts as a version to upload')
  assert.equal(ahead.behind, 0)

  // Another device uploads: the lines have diverged, one version each way.
  await writeProfile(deviceA, 'cordis.patch.yml', PATCH_A + '# from the other device\n')
  assert.equal((await deviceA.engine.push()).ok, true)
  const diverged = await findRow(deviceB)
  assert.equal(diverged.ahead, 1, 'the local commit is still to upload')
  assert.equal(diverged.behind, 1, 'the other device\'s upload is to download')
})
