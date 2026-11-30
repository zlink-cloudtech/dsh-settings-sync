import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { createEngine } from '../lib/engine.js'

// Git needs an identity for the plugin's commits; keep it in-process so the
// developer's global config is never touched.
process.env.GIT_AUTHOR_NAME = 'dsh-settings-sync test'
process.env.GIT_AUTHOR_EMAIL = 'test@example.invalid'
process.env.GIT_COMMITTER_NAME = 'dsh-settings-sync test'
process.env.GIT_COMMITTER_EMAIL = 'test@example.invalid'

const PATCH_A = `# profile patch
- id: agent-default-model
  config:
    provider: magpie
    model: "midea/volcengine-deepseek-v4.1-flash"
- id: ui-settings-general
  config:
    welcomeNoticeVersion: 2026-09-28.1
`

function packageJson(deps, bundles) {
  return `${JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: deps, dsh: { profile: { bundles } } }, null, 2)}\n`
}

/**
 * One simulated device: its own DSH home, profile directory, and engine.
 * @param {string} root
 * @param {string} name
 * @param {{ deps?: Record<string, string>, bundles?: string[], patch?: string }} [seed]
 */
async function makeDevice(root, name, seed = {}) {
  const home = path.join(root, name, 'home')
  const profileDir = path.join(home, 'profiles', 'web')
  await mkdir(profileDir, { recursive: true })
  const files = {
    'package.json': packageJson(seed.deps ?? { 'dsh-context': '0.87.2' }, seed.bundles ?? ['@deepseek-ai/dsh-base']),
    'cordis.patch.yml': seed.patch ?? PATCH_A,
    'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'pnpm-workspace.yaml': 'packages:\n  - .\n',
  }
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(profileDir, file), content, 'utf8')
  const engine = createEngine({ home, profileName: 'web', profileDir, deviceId: name })
  return { home, profileDir, engine, files }
}

/** Whether a path exists, for restore assertions. */
async function pathExists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

/** @param {string} root */
async function makeRemote(root) {
  const remote = path.join(root, 'remote.git')
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'ignore' })
  return remote
}

test('a second device adopts the repository on its first download', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.committed, true)
  assert.equal(upload.pushed, true)

  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n', deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({ dryRun: true })
  assert.equal(download.diff.length, 2)
  const applied = await deviceB.engine.pull({})
  assert.equal(applied.ok, true, applied.message)
  assert.equal(applied.restartRequired, true)
  assert.equal(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), PATCH_A)
  assert.match(await readFile(path.join(deviceB.profileDir, 'package.json'), 'utf8'), /dsh-context/)
})

test('edits on both devices survive a round trip, and the merge is id aware', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // A edits the model row; B adds a provider row and a dependency.
  const patchA = PATCH_A.replace('magpie', 'magpie-a')
  await writeFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), patchA, 'utf8')
  const patchB = `${PATCH_A}- id: llm-pi-ai
  config:
    providers:
      midea:
        displayName: Midea
`
  await writeFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), patchB, 'utf8')
  await writeFile(
    path.join(deviceB.profileDir, 'package.json'),
    packageJson({ 'dsh-context': '0.87.2', 'dsh-mcp-connector': '0.2.121' }, ['@deepseek-ai/dsh-base', 'dsh-mcp-connector']),
    'utf8',
  )

  const pushA = await deviceA.engine.push()
  assert.equal(pushA.ok, true, pushA.message)
  const pushB = await deviceB.engine.push()
  assert.equal(pushB.ok, true, pushB.message)
  assert.deepEqual(pushB.conflicts, [])

  const pullA = await deviceA.engine.pull({})
  assert.equal(pullA.ok, true, pullA.message)
  const finalPatch = await readFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), 'utf8')
  assert.match(finalPatch, /magpie-a/, 'local model edit is preserved')
  assert.match(finalPatch, /displayName: Midea/, 'remote provider row arrives')
  assert.equal((finalPatch.match(/^- id:/gm) ?? []).length, 3, 'no duplicated rows')
  const finalPackage = JSON.parse(await readFile(path.join(deviceA.profileDir, 'package.json'), 'utf8'))
  assert.equal(finalPackage.dependencies['dsh-mcp-connector'], '0.2.121')
  assert.deepEqual(finalPackage.dsh.profile.bundles, ['@deepseek-ai/dsh-base', 'dsh-mcp-connector'])
})

test('a credential-shaped value blocks the commit', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await writeFile(
    path.join(deviceA.profileDir, 'cordis.patch.yml'),
    `${PATCH_A}    headers:\n      Authorization: "Bearer abcdefghijklmnopqrstuvwxyz"\n`,
    'utf8',
  )
  const result = await deviceA.engine.push()
  assert.equal(result.ok, false)
  assert.equal(result.blocked, 'secrets')
  assert.equal(result.findings.length >= 1, true)
  const status = await deviceA.engine.status()
  assert.match(String(status.head ?? ''), /^$|^\s*$/)
})

test('download refuses to overwrite unsaved local edits without force', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  await deviceA.engine.saveConfig({ branch: 'main' })
  await writeFile(path.join(deviceA.profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nallowBuilds:\n  ssh2: true\n', 'utf8')
  await deviceA.engine.push()

  await writeFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nallowBuilds:\n  cpu-features: true\n', 'utf8')
  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'drift')

  const forced = await deviceB.engine.pull({ force: true })
  assert.equal(forced.ok, true, forced.message)
  assert.equal(forced.restartRequired, true)
  const applied = await readFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'utf8')
  assert.match(applied, /ssh2: true/)
  assert.ok(forced.backupDir, 'a backup directory is named')
  const backup = await readFile(path.join(forced.backupDir, 'pnpm-workspace.yaml'), 'utf8')
  assert.match(backup, /cpu-features: true/, 'the replaced local file is recoverable')
})

test('upload keeps a remote-only edit that this device never touched', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // A adds a bundle; B edits an unrelated file and uploads without downloading.
  await writeFile(
    path.join(deviceA.profileDir, 'package.json'),
    packageJson({ 'dsh-context': '0.87.2' }, ['@deepseek-ai/dsh-base', 'dsh-ssh']),
    'utf8',
  )
  await deviceA.engine.push()
  await writeFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), `${PATCH_A}# touched on B\n`, 'utf8')
  const upload = await deviceB.engine.push()
  assert.equal(upload.ok, true, upload.message)

  const after = await deviceA.engine.pull({ force: true })
  assert.equal(after.ok, true, after.message)
  assert.match(await readFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), 'utf8'), /touched on B/)
  const bundles = JSON.parse(await readFile(path.join(deviceA.profileDir, 'package.json'), 'utf8')).dsh.profile.bundles
  assert.deepEqual(bundles, ['@deepseek-ai/dsh-base', 'dsh-ssh'], 'the bundle A added is not reverted by B')
})

test('uploading before downloading never reverts the repository', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n', deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await deviceA.engine.push()
  const upload = await deviceB.engine.push()
  assert.equal(upload.ok, true, upload.message)
  assert.equal(upload.skipped.length, 4, 'every file the repository already owns is skipped')
  assert.match(String(upload.message), /download it first/)

  const stored = execFileSync('git', ['--git-dir', remote, 'show', 'main:profiles/web/cordis.patch.yml'], { encoding: 'utf8' })
  assert.match(stored, /agent-default-model/, 'the repository keeps device A configuration')
  assert.doesNotMatch(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /agent-default-model/,
    'and device B is left alone until it downloads')
})

test('a download from an empty repository refuses instead of clearing the profile', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const device = await makeDevice(root, 'device-only')
  const before = await Promise.all(
    Object.keys(device.files).map(async (file) => [file, await readFile(path.join(device.profileDir, file), 'utf8')]),
  )

  // No repository configured at all: the button must not touch the profile.
  const unconfigured = await device.engine.pull({})
  assert.equal(unconfigured.ok, false)
  assert.equal(unconfigured.blocked, 'no-snapshot')

  // A configured but still empty remote is the same situation.
  const remote = await makeRemote(root)
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const empty = await device.engine.pull({})
  assert.equal(empty.ok, false)
  assert.equal(empty.blocked, 'no-snapshot')
  assert.equal(empty.applied, undefined, 'nothing was applied')

  for (const [file, content] of before) {
    assert.equal(
      await readFile(path.join(device.profileDir, file), 'utf8'),
      content,
      `${file} must survive a download with nothing to download`,
    )
  }
})

test('a download removes a file the snapshot does not carry', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n', deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const repoDir = path.join(deviceA.home, 'settings-sync', 'repo')
  execFileSync('git', ['-C', repoDir, 'rm', '-q', 'profiles/web/pnpm-workspace.yaml'])
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'drop the workspace file'])
  execFileSync('git', ['-C', repoDir, 'push', '-q', 'origin', 'main'])

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.deepEqual(preview.removed, ['pnpm-workspace.yaml'], 'the preview names the file it would delete')
  assert.equal(preview.pending.find((row) => row.file === 'pnpm-workspace.yaml').operation, 'delete')

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.removed, ['pnpm-workspace.yaml'])
  await assert.rejects(readFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'utf8'), /ENOENT/,
    'the profile mirrors the snapshot instead of mixing two configurations')
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /agent-default-model/)
  assert.equal(download.restartRequired, true)

  // pnpm regenerates the removed workspace file from the snapshot on install.
  assert.equal(await pathExists(path.join(download.backupDir, 'pnpm-workspace.yaml')), true,
    'the removed file is in the backup')
})

test('the backup point is written before the profile changes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '# device b\n', deps: {}, bundles: [] })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /agent-default-model/)
  assert.match(await readFile(path.join(download.backupDir, 'cordis.patch.yml'), 'utf8'), /device b/,
    'the backup holds the pre-download bytes, not the applied ones')
  const state = JSON.parse(await readFile(path.join(deviceB.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.equal(state.rollbackPoints.length, 1)
  assert.equal(state.rollbackPoints[0].dir, download.backupDir)
})

test('rollback restores the profile exactly as the download found it', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  // The repository drops a file and rewrites another; this device has both.
  const repoDir = path.join(deviceA.home, 'settings-sync', 'repo')
  execFileSync('git', ['-C', repoDir, 'rm', '-q', 'profiles/web/pnpm-workspace.yaml'])
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'drop the workspace file'])
  execFileSync('git', ['-C', repoDir, 'push', '-q', 'origin', 'main'])

  const deviceB = await makeDevice(root, 'device-b', { patch: '# before the download\n', deps: {}, bundles: [] })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const before = {
    'cordis.patch.yml': await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'),
    'pnpm-workspace.yaml': await readFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'utf8'),
  }

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.removed, ['pnpm-workspace.yaml'])
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /agent-default-model/)

  const undo = await deviceB.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.deepEqual(undo.restored.sort(), ['cordis.patch.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'].sort())
  assert.equal(undo.redirected, undefined)
  for (const [file, content] of Object.entries(before)) {
    assert.equal(await readFile(path.join(deviceB.profileDir, file), 'utf8'), content, `${file} is back to its old bytes`)
  }
  assert.equal(undo.restartRequired, true)

  const again = await deviceB.engine.rollback({})
  assert.equal(again.ok, false)
  assert.equal(again.blocked, 'nothing-to-roll-back', 'a consumed point cannot be replayed')
})

test('rollback deletes the files the download created', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  const deviceB = await makeDevice(root, 'device-b')
  // Start from a profile that has no lockfile at all, so the download creates one.
  execFileSync('rm', ['-f', path.join(deviceB.profileDir, 'pnpm-lock.yaml')])
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await deviceB.engine.pull({ confirm: true })
  assert.equal(download.ok, true, download.message)
  assert.equal(await pathExists(path.join(deviceB.profileDir, 'pnpm-lock.yaml')), true)

  const undo = await deviceB.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.deepEqual(undo.removed, ['pnpm-lock.yaml'])
  assert.equal(await pathExists(path.join(deviceB.profileDir, 'pnpm-lock.yaml')), false,
    'a file the download created does not survive the rollback')
  assert.match(await readFile(path.join(deviceB.profileDir, 'package.json'), 'utf8'), /dsh-context/,
    'a file the download overwrote comes back')
})

test('rollback surfaces install work when package files move back', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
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
  const deps = JSON.parse(await readFile(path.join(deviceB.profileDir, 'package.json'), 'utf8')).dependencies
  assert.equal(deps['dsh-context'], '0.1.0')
})

test('deleting an edited local file still asks first, and nothing else is touched', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // The credentials file is outside the allowlist: no download may ever touch it.
  await writeFile(path.join(deviceB.profileDir, '.credentials.yaml'), 'token: local-only\n', 'utf8')

  // B edits the workspace file, then A drops it from the repository.
  await writeFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nallowBuilds:\n  ssh2: true\n', 'utf8')
  const repoDir = path.join(deviceA.home, 'settings-sync', 'repo')
  execFileSync('git', ['-C', repoDir, 'rm', '-q', 'profiles/web/pnpm-workspace.yaml'])
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'drop the workspace file'])
  execFileSync('git', ['-C', repoDir, 'push', '-q', 'origin', 'main'])

  const blocked = await deviceB.engine.pull({})
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, 'drift', 'removing an edited file is destructive, so it asks first')
  assert.deepEqual(blocked.removed, ['pnpm-workspace.yaml'])
  assert.match(await readFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'utf8'), /ssh2/,
    'the blocked download left the edited file in place')

  const forced = await deviceB.engine.pull({ force: true })
  assert.equal(forced.ok, true, forced.message)
  assert.deepEqual(forced.removed, ['pnpm-workspace.yaml'])
  assert.equal(await pathExists(path.join(deviceB.profileDir, 'pnpm-workspace.yaml')), false)
  assert.equal(await readFile(path.join(deviceB.profileDir, '.credentials.yaml'), 'utf8'), 'token: local-only\n',
    'a file outside the allowlist is never written or removed')
})

test('a lockfile rewritten by an install does not block the next download', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  // An install legitimately rewrites the lockfile; that is not unsynced work.
  await writeFile(
    path.join(deviceB.profileDir, 'pnpm-lock.yaml'),
    'lockfileVersion: 9\nimporters:\n  .: {}\npackages: {}\n',
    'utf8',
  )
  await writeFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), `${PATCH_A}- id: extra-row\n  config:\n    enabled: true\n`, 'utf8')
  await deviceA.engine.push()

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.drift, [], 'the regenerated lockfile is an artifact, not a local edit')
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /extra-row/)
})

test('a deletion never triggers the install that would recreate the file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  const repoDir = path.join(deviceA.home, 'settings-sync', 'repo')
  execFileSync('git', ['-C', repoDir, 'rm', '-q', 'profiles/web/pnpm-workspace.yaml'])
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'drop the workspace file'])
  execFileSync('git', ['-C', repoDir, 'push', '-q', 'origin', 'main'])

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
  assert.equal(await pathExists(path.join(deviceB.profileDir, 'pnpm-workspace.yaml')), false)
})

test('a first download onto a configured device asks before replacing it', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  // This device was never synced, and its patch layer already carries rows.
  const deviceB = await makeDevice(root, 'device-b', { patch: '# mine\n- id: agent-default-model\n  config:\n    provider: local\n' })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const before = await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8')

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.needsConfirm, true, 'the preview announces the confirmation')
  assert.equal(preview.ownConfig.hasOwn, true)
  assert.equal(preview.ownConfig.patchRows, 1)

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.equal(refused.reason, 'first-apply')
  assert.deepEqual(refused.willWrite, ['cordis.patch.yml'], 'only the file that actually differs is listed')
  assert.deepEqual(refused.willDelete, [])
  assert.equal(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), before,
    'nothing is written before the user confirms')

  const applied = await deviceB.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.equal(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), PATCH_A)
})

test('a pristine profile adopts a repository without asking', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()

  // A freshly bootstrapped profile: no patch rows, no plugins beyond the template.
  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n', deps: { 'dsh-context': '0.87.2' } })
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const status = await deviceB.engine.status()
  assert.equal(status.synced, false)
  assert.equal(status.ownConfig, undefined, 'status stays offline until the snapshot is fetched')

  const preview = await deviceB.engine.pull({ dryRun: true })
  assert.equal(preview.ownConfig.hasOwn, false, 'a template profile carries no configuration of its own')
  assert.equal(preview.needsConfirm, false)

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.equal(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), PATCH_A)
})

test('a device that already synced is not asked again for routine updates', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n' })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  assert.equal((await deviceB.engine.pull({})).ok, true)

  await writeFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), `${PATCH_A}- id: late-row\n  config:\n    on: true\n`, 'utf8')
  await deviceA.engine.push()
  const update = await deviceB.engine.pull({})
  assert.equal(update.ok, true, update.message)
  assert.equal(update.blocked, undefined)
  assert.equal(update.ownConfig, undefined, 'the anchor, not a heuristic, protects a synced device')
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /late-row/)
})

test('a configured device that was synced still needs consent for its own edits', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-'))
  const remote = await makeRemote(root)
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await makeDevice(root, 'device-b', { patch: '[]\n' })
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceA.engine.push()
  await deviceB.engine.pull({})

  await writeFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), `${PATCH_A}# local row\n- id: local-only-row\n  config:\n    mine: true\n`, 'utf8')
  await writeFile(path.join(deviceA.profileDir, 'cordis.patch.yml'), `${PATCH_A}- id: remote-row\n  config:\n    theirs: true\n`, 'utf8')
  await deviceA.engine.push()

  const refused = await deviceB.engine.pull({})
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'drift')
  assert.deepEqual(refused.drift.map((row) => row.file), ['cordis.patch.yml'])
})
