import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A } from '../support/fixtures.js'
import { makeDevice, readProfile, removeProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote } from '../support/remote.js'

async function setup(t, label = 'engine-rollback') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

async function stateOf(device) {
  return JSON.parse(await readFile(path.join(device.home, 'settings-sync', 'state.json'), 'utf8'))
}

test('rollback restores the profile exactly as the download found it', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  // The repository drops a file and rewrites another; this device has both.
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml')

  const deviceB = await makeDevice(root, 'device-b', { patch: '# before the download\n', deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const before = {
    'cordis.patch.yml': await readProfile(deviceB, 'cordis.patch.yml'),
    'pnpm-workspace.yaml': await readProfile(deviceB, 'pnpm-workspace.yaml'),
  }

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.removed, ['pnpm-workspace.yaml'])
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /agent-default-model/)

  const undo = await deviceB.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.deepEqual(undo.restored.sort(), ['cordis.patch.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'].sort())
  assert.equal(undo.redirected, undefined)
  for (const [file, content] of Object.entries(before)) {
    assert.equal(await readProfile(deviceB, file), content, `${file} is back to its old bytes`)
  }
  assert.equal(undo.restartRequired, true)

  const again = await deviceB.engine.rollback({})
  assert.equal(again.ok, false)
  assert.equal(again.blocked, 'nothing-to-roll-back', 'a consumed point cannot be replayed')
})

test('rollback deletes the files the download created', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const deviceB = await makeDevice(root, 'device-b')
  // Start from a profile that has no lockfile at all, so the download creates one.
  await removeProfile(deviceB, 'pnpm-lock.yaml')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({ confirm: true })
  assert.equal(download.ok, true, download.message)
  assert.equal(await exists(path.join(deviceB.profileDir, 'pnpm-lock.yaml')), true)

  const undo = await deviceB.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.deepEqual(undo.removed, ['pnpm-lock.yaml'])
  assert.equal(await exists(path.join(deviceB.profileDir, 'pnpm-lock.yaml')), false,
    'a file the download created does not survive the rollback')
  assert.match(await readProfile(deviceB, 'package.json'), /dsh-context/,
    'a file the download overwrote comes back')
})

test('rollback surfaces install work when package files move back', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const deviceB = await makeDevice(root, 'device-b', { deps: { 'dsh-context': '0.1.0' }, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceB.engine.pull({ confirm: true })
  let installs = 0
  const undo = await deviceB.engine.rollback({ installRunner: async () => { installs += 1; return { ok: true } } })
  assert.equal(undo.ok, true, undo.message)
  assert.equal(installs, 1)
  const deps = JSON.parse(await readProfile(deviceB, 'package.json')).dependencies
  assert.equal(deps['dsh-context'], '0.1.0')
})

test('a rollback whose backup is missing refuses and leaves the profile alone', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const deviceB = await makeDevice(root, 'device-b', { patch: '# local\n', deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  const applied = await readProfile(deviceB, 'cordis.patch.yml')

  await rm(path.join(download.backupDir, 'cordis.patch.yml'))
  const undo = await deviceB.engine.rollback({})
  assert.equal(undo.ok, false)
  assert.equal(undo.blocked, 'backup-missing')
  assert.equal(undo.backupDir, download.backupDir)
  assert.match(String(undo.message), /restore it by hand/)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), applied,
    'the aborted rollback does not half-restore a profile')
})

test('rollback points are pruned to the five newest downloads', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  const backupDirs = []
  for (let index = 0; index < 6; index += 1) {
    await writeProfile(
      deviceA,
      'cordis.patch.yml',
      `${PATCH_A}- id: round-${index}\n  config:\n    index: ${index}\n`,
    )
    assert.equal((await deviceA.engine.push()).ok, true)
    const download = await deviceB.engine.pull({})
    assert.equal(download.ok, true, download.message)
    backupDirs.push(download.backupDir)
  }

  const state = await stateOf(deviceB)
  assert.equal(state.rollbackPoints.length, 5, 'only five points stay restorable')
  assert.deepEqual(state.rollbackPoints.map((point) => point.dir), backupDirs.slice(1).reverse(),
    'the newest point is first and the oldest is gone')
  assert.equal(await exists(backupDirs[0]), false, 'the pruned backup directory is deleted')
  for (const dir of backupDirs.slice(1)) assert.equal(await exists(dir), true)
})
