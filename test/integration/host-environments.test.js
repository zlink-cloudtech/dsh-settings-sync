import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { call, startPlugin } from '../support/host.js'
import { makeProfile, readProfile, readStateFile, writeProfile, writeStateFile } from '../support/profile.js'
import { makeBareRemote, remoteBranchExists, remoteShow } from '../support/remote.js'
import { waitFor } from '../support/wait.js'

async function setup(t, label = 'host-environments') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** A profile with the plugin applied, cleaned up with the test. */
async function start(t, root, name, seed, rowConfig = {}) {
  const profile = await makeProfile(root, name, seed)
  const harness = await startPlugin({ ...profile, name: 'web' }, rowConfig)
  t.after(() => harness.dispose())
  return { profile, harness }
}

/** Create an environment and select it: creating only registers the channel. */
async function createAndSelect(harness, params) {
  const created = await call(harness, 'createEnvironment', params)
  if (created.body.ok !== true) return created
  const id = created.body.data.environment.id
  const switched = await call(harness, 'switchEnvironment', { id })
  assert.equal(switched.body.data.ok, true, JSON.stringify(switched.body.data))
  return created
}

test('the route creates, switches, renames, and removes environments', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { harness } = await start(t, root, 'device-a')
  assert.equal((await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })).body.ok, true)
  assert.equal((await call(harness, 'push')).body.data.ok, true)

  const created = await createAndSelect(harness, { name: '公司' })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  assert.equal(created.body.data.environment.name, '公司')
  const branch = created.body.data.branch
  assert.equal((await call(harness, 'push')).body.data.ok, true, 'the channel exists on the remote before it is removed')

  const status = await call(harness, 'status')
  assert.equal(status.body.data.environment.id, branch)
  assert.equal(status.body.data.branch, branch)
  assert.equal(status.body.data.environments.length, 2)

  const duplicate = await call(harness, 'createEnvironment', { name: '公司' })
  assert.equal(duplicate.status, 200)
  assert.equal(duplicate.body.ok, false)
  assert.equal(duplicate.body.data.blocked, 'name-conflict')

  const renamed = await call(harness, 'renameEnvironment', { id: branch, name: '公司总部' })
  assert.equal(renamed.body.ok, true)
  assert.equal(renamed.body.data.environment.name, '公司总部')
  assert.equal((await call(harness, 'status')).body.data.environment.name, '公司总部')

  const unconfirmed = await call(harness, 'deleteEnvironment', { id: branch })
  assert.equal(unconfirmed.body.ok, false)
  assert.equal(unconfirmed.body.data.blocked, 'confirm')
  const removed = await call(harness, 'deleteEnvironment', { id: branch, confirm: true })
  assert.equal(removed.body.ok, true)
  assert.equal(removed.body.data.currentEnvironment, null)
  const after = await call(harness, 'status')
  assert.equal(after.body.data.environment, null)
  assert.deepEqual(after.body.data.environments.map((entry) => entry.id), ['main'], 'only the removed environment is gone')
  assert.equal(after.body.data.environments[0].current, false)

  // What removal kept is still on the remote, and the route can prune it
  // afterwards without an environment standing behind the branch.
  const orphan = await call(harness, 'deleteRemoteEnvironment', { branch })
  assert.equal(orphan.body.ok, false)
  assert.equal(orphan.body.data.blocked, 'confirm', 'the route keeps the second confirmation')
  const pruned = await call(harness, 'deleteRemoteEnvironment', { branch, confirm: true })
  assert.equal(pruned.body.ok, true)
  assert.equal(pruned.body.data.remoteDeleted, true)
  assert.equal(remoteBranchExists(remote, branch), false, 'the branch left on the remote is gone')
})

test('one device discovers and joins the environment another device uploaded', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const a = await start(t, root, 'device-a')
  const b = await start(t, root, 'device-b')
  for (const device of [a, b]) {
    assert.equal((await call(device.harness, 'saveConfig', { repoUrl: remote, branch: 'main' })).body.ok, true)
  }
  assert.equal((await call(a.harness, 'push')).body.data.ok, true)
  const created = await createAndSelect(a.harness, { name: '公司' })
  assert.equal(created.body.ok, true)
  const branch = created.body.data.branch
  await writeProfile(a.profile, 'cordis.patch.yml', '[]\n- id: company-only\n')
  assert.equal((await call(a.harness, 'push')).body.data.ok, true)

  const discovered = await call(b.harness, 'discoverEnvironments')
  assert.equal(discovered.body.ok, true, JSON.stringify(discovered.body))
  const entry = discovered.body.data.environments.find((row) => row.branch === branch)
  assert.equal(entry.name, '公司')
  assert.equal(entry.known, false)

  const joined = await call(b.harness, 'joinEnvironment', { branch })
  assert.equal(joined.body.ok, true, JSON.stringify(joined.body))
  assert.equal(joined.body.data.environment.name, '公司')
  assert.equal((await call(b.harness, 'status')).body.data.environment.id, 'main', 'joining does not select the channel')
  const switched = await call(b.harness, 'switchEnvironment', { id: branch })
  assert.equal(switched.body.data.ok, true, JSON.stringify(switched.body.data))
  assert.equal((await call(b.harness, 'status')).body.data.environment.id, branch)

  const applied = await call(b.harness, 'pull', { confirm: true })
  assert.equal(applied.body.data.ok, true, JSON.stringify(applied.body.data))
  assert.match(await readProfile(b.profile, 'cordis.patch.yml'), /company-only/)
})

test('an automatic upload acts only on the selected environment', { timeout: 30_000 }, async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await start(t, root, 'device-a')
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(harness, 'push')).body.data.ok, true)
  const work = await createAndSelect(harness, { name: '公司' })
  assert.equal(work.body.ok, true)
  const branch = work.body.data.branch
  assert.equal((await call(harness, 'push')).body.data.ok, true)

  const back = await call(harness, 'switchEnvironment', { id: 'main' })
  assert.equal(back.body.ok, true, JSON.stringify(back.body))
  const state = await readStateFile(profile.home)
  assert.equal(state.pendingUploadAt, null)

  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPush: true })
  // The deadline is aged before the edit: the edit then starts a countdown that is
  // already over, so the upload runs immediately instead of after an hour.
  await writeStateFile(profile.home, { pendingUploadAt: new Date(Date.now() - 2 * 3_600_000).toISOString() })
  await writeProfile(profile, 'cordis.patch.yml', '[]\n- id: auto-main\n')

  // The remote becomes visible the instant the push returns, a moment before the
  // Host settles the deadline it was counting. Wait for the state the reader
  // sees, not for the push alone, or a loaded machine reads the state inside that
  // window and reports a deadline that is about to be cleared.
  await waitFor(async () => {
    try {
      if (!remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml').includes('auto-main')) return false
      const state = await readStateFile(profile.home)
      return state.pendingUploadAt === null
    } catch {
      return false
    }
  }, { timeoutMs: 20_000, intervalMs: 250, label: 'the automatic upload of the selected environment' })
  assert.doesNotMatch(remoteShow(remote, branch, 'profiles/web/cordis.patch.yml'), /auto-main/, 'the other environment is not touched')
  const finalState = await readStateFile(profile.home)
  assert.equal(finalState.pendingUploadAt, null, 'the deadline is cleared once the upload ran')
})

test('a patch row can start a profile in a named environment', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const first = await start(t, root, 'device-a')
  await call(first.harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(first.harness, 'push')).body.data.ok, true)
  const created = await createAndSelect(first.harness, { name: '公司' })
  assert.equal(created.body.ok, true)
  const branch = created.body.data.branch
  assert.equal((await call(first.harness, 'push')).body.data.ok, true)
  first.harness.dispose()

  const restarted = await start(t, root, 'device-a', {}, {
    repoUrl: remote,
    branch: 'main',
    environment: '公司',
  })
  const status = await call(restarted.harness, 'status')
  assert.equal(status.body.data.environment.id, branch, 'the patch selected the named environment')
  assert.equal(status.body.data.environment.name, '公司')

  const restartedUnknown = await start(t, root, 'device-a', {}, {
    repoUrl: remote,
    branch: 'main',
    environment: 'Does Not Exist',
  })
  assert.equal((await call(restartedUnknown.harness, 'status')).body.data.environment.id, branch,
    'an unknown environment name does not move the profile')
})

test('diagnostics name the current environment without leaking a path or a remote', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { harness } = await start(t, root, 'device-a')
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(harness, 'push')).body.data.ok, true)
  const created = await createAndSelect(harness, { name: '公司' })
  assert.equal(created.body.ok, true)

  const diagnostics = await call(harness, 'diagnostics')
  assert.equal(diagnostics.status, 200)
  assert.equal(diagnostics.body.data.fields.environment, '公司')
  assert.equal(diagnostics.body.data.fields.environmentBranch, created.body.data.branch)
  assert.equal(diagnostics.body.data.fields.environmentDefault, false)
  assert.equal(diagnostics.body.data.fields.environmentCount, 2)
})

test('the route passes a named branch through to the environment it creates', async (t) => {
  const root = await setup(t, 'host-named-branch')
  const remote = await makeBareRemote(root)
  const { harness } = await start(t, root, 'device-a')
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(harness, 'push')).body.data.ok, true)

  const created = await createAndSelect(harness, { name: 'Work', branch: 'team/work' })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  assert.equal(created.body.data.branch, 'team/work')
  assert.equal((await call(harness, 'status')).body.data.branch, 'team/work', 'the created environment is current')

  const refused = await call(harness, 'createEnvironment', { name: 'Home', branch: 'work lab' })
  assert.equal(refused.status, 200, 'a refused creation is data, not a transport failure')
  assert.equal(refused.body.data.blocked, 'invalid-branch')
  assert.equal((await call(harness, 'status')).body.data.environments.length, 2, 'nothing was registered')
})
