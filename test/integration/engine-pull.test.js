import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B, packageJson } from '../support/fixtures.js'
import { makeDevice, profilePath, readProfile, removeProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote, remoteShow, syncRepoDir } from '../support/remote.js'
import { exists } from '../support/paths.js'

async function setup(t, label = 'engine-pull') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** Two devices already sharing one seeded repository. */
async function syncedPair(t) {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})
  return { root, remote, deviceA, deviceB }
}

test('a second device adopts the repository on its first download', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, true, upload.message)

  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({ dryRun: true })
  assert.equal(download.diff.length, 2)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_B, 'the preview wrote nothing')

  const applied = await deviceB.engine.pull({})
  assert.equal(applied.ok, true, applied.message)
  assert.equal(applied.restartRequired, true)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_A)
  assert.match(await readProfile(deviceB, 'package.json'), /dsh-context/)
})

test('edits on both devices survive a round trip, and the merge is id aware', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // A edits the model row; B adds a provider row and a dependency.
  await writeProfile(deviceA, 'cordis.patch.yml', PATCH_A.replace('magpie', 'magpie-a'))
  await writeProfile(deviceB, 'cordis.patch.yml', `${PATCH_A}- id: llm-pi-ai
  config:
    providers:
      midea:
        displayName: Midea
`)
  await writeProfile(
    deviceB,
    'package.json',
    packageJson({ 'dsh-context': '0.87.2', 'dsh-mcp-connector': '0.2.121' }, ['@deepseek-ai/dsh-base', 'dsh-mcp-connector']),
  )

  assert.equal((await deviceA.engine.push()).ok, true)
  const pushB = await deviceB.engine.push()
  assert.equal(pushB.ok, true, pushB.message)
  assert.deepEqual(pushB.conflicts, [])

  const pullA = await deviceA.engine.pull({})
  assert.equal(pullA.ok, true, pullA.message)
  const finalPatch = await readProfile(deviceA, 'cordis.patch.yml')
  assert.match(finalPatch, /magpie-a/, 'local model edit is preserved')
  assert.match(finalPatch, /displayName: Midea/, 'remote provider row arrives')
  assert.equal((finalPatch.match(/^- id:/gm) ?? []).length, 3, 'no duplicated rows')
  const finalPackage = JSON.parse(await readProfile(deviceA, 'package.json'))
  assert.equal(finalPackage.dependencies['dsh-mcp-connector'], '0.2.121')
  assert.deepEqual(finalPackage.dsh.profile.bundles, ['@deepseek-ai/dsh-base', 'dsh-mcp-connector'])
})

test('download refuses to overwrite unsaved local edits without force', async (t) => {
  const { deviceA, deviceB } = await syncedPair(t)

  await writeProfile(deviceA, 'pnpm-workspace.yaml', 'packages:\n  - .\nallowBuilds:\n  ssh2: true\n')
  await deviceA.engine.push()

  await writeProfile(deviceB, 'pnpm-workspace.yaml', 'packages:\n  - .\nallowBuilds:\n  cpu-features: true\n')
  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'drift')
  assert.deepEqual(refused.drift.map((row) => row.file), ['pnpm-workspace.yaml'])

  const forced = await deviceB.engine.pull({ force: true })
  assert.equal(forced.ok, true, forced.message)
  assert.equal(forced.restartRequired, true)
  const applied = await readProfile(deviceB, 'pnpm-workspace.yaml')
  assert.match(applied, /ssh2: true/)
  assert.ok(forced.backupDir, 'a backup directory is named')
  assert.match(await readProfile({ profileDir: forced.backupDir }, 'pnpm-workspace.yaml'), /cpu-features: true/,
    'the replaced local file is recoverable')
})

test('a download from an empty repository refuses instead of clearing the profile', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-only')
  const before = {
    'package.json': await readProfile(device, 'package.json'),
    'cordis.patch.yml': await readProfile(device, 'cordis.patch.yml'),
    'pnpm-lock.yaml': await readProfile(device, 'pnpm-lock.yaml'),
    'pnpm-workspace.yaml': await readProfile(device, 'pnpm-workspace.yaml'),
  }

  // No repository configured at all: the button must not touch the profile.
  const unconfigured = await device.engine.pull({})
  assert.equal(unconfigured.ok, false)
  assert.equal(unconfigured.blocked, 'no-snapshot')

  // A configured but still empty remote is the same situation.
  const remote = await makeBareRemote(root)
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const empty = await device.engine.pull({})
  assert.equal(empty.ok, false)
  assert.equal(empty.blocked, 'no-snapshot')
  assert.equal(empty.emptyRemote, true, 'the refusal names the empty repository')
  assert.match(String(empty.message), /empty/)
  assert.equal(empty.applied, undefined, 'nothing was applied')

  for (const [file, content] of Object.entries(before)) {
    assert.equal(await readProfile(device, file), content, `${file} must survive a download with nothing to download`)
  }
})

test('a download removes a file the snapshot does not carry', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml')

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.deepEqual(preview.removed, ['pnpm-workspace.yaml'], 'the preview names the file it would delete')
  assert.equal(preview.pending.find((row) => row.file === 'pnpm-workspace.yaml').operation, 'delete')

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.removed, ['pnpm-workspace.yaml'])
  assert.equal(await exists(profilePath(deviceB, 'pnpm-workspace.yaml')), false,
    'the profile mirrors the snapshot instead of mixing two configurations')
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /agent-default-model/)
  assert.equal(download.restartRequired, true)
  assert.equal(await exists(path.join(download.backupDir, 'pnpm-workspace.yaml')), true, 'the removed file is in the backup')
})

test('the backup point is written before the profile changes', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '# device b\n', deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /agent-default-model/)
  assert.match(await readProfile({ profileDir: download.backupDir }, 'cordis.patch.yml'), /device b/,
    'the backup holds the pre-download bytes, not the applied ones')
  const state = JSON.parse(await readFile(path.join(deviceB.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.equal(state.rollbackPoints.length, 1)
  assert.equal(state.rollbackPoints[0].dir, download.backupDir)
})

test('a lockfile rewritten by an install does not block the next download', async (t) => {
  const { deviceA, deviceB } = await syncedPair(t)

  // An install legitimately rewrites the lockfile; that is not unsynced work.
  await writeProfile(deviceB, 'pnpm-lock.yaml', 'lockfileVersion: 9\nimporters:\n  .: {}\npackages: {}\n')
  await writeProfile(deviceA, 'cordis.patch.yml', `${PATCH_A}- id: extra-row\n  config:\n    enabled: true\n`)
  await deviceA.engine.push()

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.drift, [], 'the regenerated lockfile is an artifact, not a local edit')
  assert.match(await readProfile(deviceB, 'cordis.patch.yml'), /extra-row/)
})

test('a deletion never triggers the install that would recreate the file', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml')

  const deviceB = await makeDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  let installs = 0
  const download = await deviceB.engine.pull({
    confirm: true,
    installRunner: async () => { installs += 1; return { ok: true } },
  })
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.removed, ['pnpm-workspace.yaml'])
  assert.equal(installs, 0, 'an install here would bring the removed file back')
  assert.equal(await exists(profilePath(deviceB, 'pnpm-workspace.yaml')), false)
})

test('deleting an edited local file still asks first, and nothing else is touched', async (t) => {
  const { deviceA, deviceB } = await syncedPair(t)

  // The credentials file is outside the allowlist: no download may ever touch it.
  await writeProfile(deviceB, '.credentials.yaml', 'token: local-only\n')

  // B edits the workspace file, then A drops it from the repository.
  await writeProfile(deviceB, 'pnpm-workspace.yaml', 'packages:\n  - .\nallowBuilds:\n  ssh2: true\n')
  dropRemoteFile(deviceA, 'profiles/web/pnpm-workspace.yaml')

  const blocked = await deviceB.engine.pull({})
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, 'drift', 'removing an edited file is destructive, so it asks first')
  assert.deepEqual(blocked.removed, ['pnpm-workspace.yaml'])
  assert.match(await readProfile(deviceB, 'pnpm-workspace.yaml'), /ssh2/,
    'the blocked download left the edited file in place')

  const forced = await deviceB.engine.pull({ force: true })
  assert.equal(forced.ok, true, forced.message)
  assert.deepEqual(forced.removed, ['pnpm-workspace.yaml'])
  assert.equal(await exists(`${deviceB.profileDir}/pnpm-workspace.yaml`), false)
  assert.equal(await readProfile(deviceB, '.credentials.yaml'), 'token: local-only\n',
    'a file outside the allowlist is never written or removed')
})

test('a dirty sync worktree blocks the download instead of merging into it', async (t) => {
  const { deviceB } = await syncedPair(t)
  const before = await readProfile(deviceB, 'cordis.patch.yml')
  await appendFile(path.join(syncRepoDir(deviceB), 'profiles/web/cordis.patch.yml'), '# uncommitted work\n', 'utf8')

  const blocked = await deviceB.engine.pull({})
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, 'dirty')
  assert.match(String(blocked.message), /uncommitted changes/)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), before, 'the profile is untouched')
})

test('a merge conflict blocks the download and leaves the local configuration alone', async (t) => {
  const { remote, deviceA, deviceB } = await syncedPair(t)

  // Both devices build a sibling commit on the same base; the second one is
  // published out of band (a device that was offline while the other uploaded).
  await writeProfile(deviceA, 'cordis.patch.yml', PATCH_A.replace('magpie', 'magpie-a'))
  await deviceA.engine.push()

  const repoB = syncRepoDir(deviceB)
  // B changes the same row and adds a row of its own, so the merge conflict and
  // a real pending write co-exist when A fetches the forced branch.
  await writeFile(
    path.join(repoB, 'profiles/web/cordis.patch.yml'),
    `${PATCH_A.replace('magpie', 'magpie-b')}- id: remote-row\n  config:\n    theirs: true\n`,
    'utf8',
  )
  execFileSync('git', ['-C', repoB, 'add', '-A'])
  execFileSync('git', ['-C', repoB, 'commit', '-q', '--no-verify', '-m', 'offline device b'])
  execFileSync('git', ['-C', repoB, 'push', '-q', '--force', 'origin', 'main'])

  const blocked = await deviceA.engine.pull({})
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, 'conflicts')
  assert.equal(blocked.conflicts.length, 1)
  assert.match(await readProfile(deviceA, 'cordis.patch.yml'), /magpie-a/, 'the local configuration is not rewritten')
  assert.doesNotMatch(await readProfile(deviceA, 'cordis.patch.yml'), /remote-row/)
  assert.match(remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml'), /magpie-b/)
})

test('a dry run writes nothing and runs no install', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  const before = await readProfile(deviceB, 'package.json')
  let installs = 0

  const preview = await deviceB.engine.pull({ dryRun: true, installRunner: async () => { installs += 1; return { ok: true } } })
  assert.equal(preview.ok, true, preview.message)
  assert.equal(preview.diff.length > 0, true)
  assert.equal(installs, 0)
  assert.equal(await readProfile(deviceB, 'package.json'), before)
  assert.deepEqual(preview.applied, undefined, 'a preview applies nothing')
})

test('removing a synced file locally is reported as a pending write on download', async (t) => {
  const { deviceB } = await syncedPair(t)
  await removeProfile(deviceB, 'pnpm-lock.yaml')
  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.pending.find((row) => row.file === 'pnpm-lock.yaml').operation, 'write')
})

test('a download preview shows the line diff between this device and the repository', async (t) => {
  const { deviceB } = await syncedPair(t)
  // This device moved its patch layer away from what the repository carries.
  await writeProfile(deviceB, 'cordis.patch.yml', PATCH_B)

  const preview = await deviceB.engine.pull({ dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  const row = preview.changes.files.find((file) => file.path === 'cordis.patch.yml')
  assert.ok(row, JSON.stringify(preview.changes))
  assert.equal(row.status, 'modified')
  assert.equal(row.binary, false)
  assert.ok(row.deletions >= 1, 'the configuration this device holds now is removed')
  assert.ok(row.additions >= 1, 'the configuration the repository carries is added')
  assert.match(row.patch, /^--- a\/cordis\.patch\.yml$/m, 'the file carries its own patch')
  assert.match(row.patch, /^\+\+\+ b\/cordis\.patch\.yml$/m)
  assert.match(row.patch, /^-\[\]$/m)
  assert.match(row.patch, /^\+# profile patch$/m)
  assert.equal(await readProfile(deviceB, 'cordis.patch.yml'), PATCH_B, 'a preview writes nothing')
})

test('a download preview without the diff option reads no patch at all', async (t) => {
  const { deviceB } = await syncedPair(t)
  await writeProfile(deviceB, 'cordis.patch.yml', PATCH_B)

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.ok, true)
  assert.equal(preview.changes, undefined, 'the startup check never pays for a patch')
  assert.equal(preview.diff.length > 0, true, 'the differing rows are still reported')
})

test('a download preview reports a whole-file addition', async (t) => {
  const { deviceB } = await syncedPair(t)
  await removeProfile(deviceB, 'pnpm-workspace.yaml')

  const preview = await deviceB.engine.pull({ dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  const row = preview.changes.files.find((file) => file.path === 'pnpm-workspace.yaml')
  assert.equal(row.status, 'added', 'the file the device is missing is added whole')
  assert.equal(row.deletions, 0)
  assert.match(row.patch, /^new file mode 100644$/m)
  assert.match(row.patch, /^\+packages:$/m)
})

test('a plugin data path is compared by digest instead of as a patch', async (t) => {
  const root = await setup(t, 'pull-data-change')
  const remote = await makeBareRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  const dataFile = path.join(deviceA.home, 'storages', 'workspace.json')
  await mkdir(path.dirname(dataFile), { recursive: true })
  await writeFile(dataFile, '{"unit":{"version":1}}\n', 'utf8')
  assert.equal((await deviceA.engine.push()).ok, true)

  const deviceB = await makeDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await deviceB.engine.pull({ confirm: true })).ok, true)
  // A local edit to the restored data is what a download would replace.
  await writeFile(path.join(deviceB.home, 'storages', 'workspace.json'), '{"unit":{"version":2}}\n', 'utf8')

  const preview = await deviceB.engine.pull({ dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.changes.data, [
    { path: 'storages/workspace.json', status: 'modified', kind: 'file' },
  ])
  assert.deepEqual(preview.changes.files.map((file) => file.path), [], 'plugin data never becomes a line patch')
})

test('a change above the line cap is reported as the file list alone', async (t) => {
  const { deviceB } = await syncedPair(t)
  const many = Array.from({ length: 2100 }, (_, index) => `row-${index}`).join('\n') + '\n'
  await writeProfile(deviceB, 'cordis.patch.yml', many)

  const preview = await deviceB.engine.pull({ dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.changes.files.map((file) => file.path), ['cordis.patch.yml'])
  assert.equal(preview.changes.files[0].patch, '', 'a change this large is listed without its patch')
  assert.equal(preview.changes.truncated, true)
})
