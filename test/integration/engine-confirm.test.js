import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote } from '../support/remote.js'

async function setup(t, label = 'engine-confirm') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** One seeded repository plus a never-synced device that already has a profile. */
async function seededRemote(t, label = 'engine-confirm') {
  const root = await setup(t, label)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  return { root, remote, deviceA }
}

test('a first download onto a configured device asks before replacing it', async (t) => {
  const { root, remote } = await seededRemote(t)

  // This device was never synced, and its patch layer already carries rows.
  const deviceB = await makeDevice(root, 'device-b', {
    patch: '# mine\n- id: agent-default-model\n  config:\n    provider: local\n',
  })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const before = await readProfile(deviceB, 'cordis.patch.yml')

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.needsConfirm, true, 'the preview announces the confirmation')
  assert.equal(preview.ownConfig.hasOwn, true)
  assert.equal(preview.ownConfig.patchRows, 1)
  assert.equal(preview.willWrite.includes('cordis.patch.yml'), true)
  assert.deepEqual(preview.willDelete, [])

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.equal(refused.reason, 'first-apply')
  assert.deepEqual(refused.willWrite, ['cordis.patch.yml'], 'only the file that actually differs is listed')
  assert.deepEqual(refused.willDelete, [])
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), before, 'nothing is written before the user confirms')

  const applied = await deviceB.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_A)
})

test('a dependency this device installed also counts as its own configuration', async (t) => {
  const { root, remote } = await seededRemote(t)
  const deviceB = await makeDevice(root, 'device-b', {
    patch: PATCH_B,
    deps: { 'dsh-context': '0.87.2', 'local-plugin': '1.0.0' },
    bundles: ['@deepseek-ai/dsh-base'],
  })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.blocked, 'confirm')
  assert.deepEqual(refused.ownConfig.extraDependencies, ['local-plugin'])
  assert.equal(refused.ownConfig.patchRows, 0)

  const applied = await deviceB.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.deepEqual(JSON.parse(await readProfile(deviceB, 'package.json')).dependencies, { 'dsh-context': '0.87.2' },
    'the repository dependency list replaces the local one after consent')
})

test('a bundle this device added also counts as its own configuration', async (t) => {
  const { root, remote } = await seededRemote(t)
  const deviceB = await makeDevice(root, 'device-b', {
    patch: PATCH_B,
    bundles: ['@deepseek-ai/dsh-base', 'local-bundle'],
  })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.blocked, 'confirm')
  assert.deepEqual(refused.ownConfig.extraBundles, ['local-bundle'])
})

test('the confirmation lists a file the download would delete', async (t) => {
  const { root, remote, deviceA } = await seededRemote(t)
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml')

  const deviceB = await makeDevice(root, 'device-b', {
    patch: '# mine\n- id: local-row\n  config:\n    mine: true\n',
  })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.blocked, 'confirm')
  assert.deepEqual(refused.willDelete, ['pnpm-workspace.yaml'])
  assert.equal(await exists(`${deviceB.profileDir}/pnpm-workspace.yaml`), true,
    'a refused first download deletes nothing')

  const applied = await deviceB.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.deepEqual(applied.removed, ['pnpm-workspace.yaml'])
  assert.equal(await exists(`${deviceB.profileDir}/pnpm-workspace.yaml`), false)
})

test('a pristine profile adopts a repository without asking', async (t) => {
  const { root, remote } = await seededRemote(t)

  // A freshly bootstrapped profile: no patch rows, no plugins beyond the template.
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: { 'dsh-context': '0.87.2' } })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const status = await deviceB.engine.status()
  assert.equal(status.synced, false)
  assert.equal(status.ownConfig, undefined, 'status stays offline until the snapshot is fetched')

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.ownConfig.hasOwn, false, 'a template profile carries no configuration of its own')
  assert.equal(preview.needsConfirm, false)

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_A)
})

test('a device that already synced is not asked again for routine updates', async (t) => {
  const { root, remote, deviceA } = await seededRemote(t)
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceB.engine.pull({})).ok, true)

  await writeProfile(deviceA, 'cordis.patch.yml', `${PATCH_A}- id: late-row\n  config:\n    on: true\n`)
  await deviceA.engine.push()
  const update = await deviceB.engine.pull({})
  assert.equal(update.ok, true, update.message)
  assert.equal(update.blocked, undefined)
  assert.equal(update.ownConfig, undefined, 'the anchor, not a heuristic, protects a synced device')
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /late-row/)
})

test('a synced device still needs consent for edits it made after the last sync', async (t) => {
  const { root, remote, deviceA } = await seededRemote(t)
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceB.engine.pull({})

  await writeProfile(deviceB, 'cordis.patch.yml', `${PATCH_A}# local row\n- id: local-only-row\n  config:\n    mine: true\n`)
  await writeProfile(deviceA, 'cordis.patch.yml', `${PATCH_A}- id: remote-row\n  config:\n    theirs: true\n`)
  await deviceA.engine.push()

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'drift')
  assert.deepEqual(refused.drift.map((row) => row.file), ['cordis.patch.yml'])
})
