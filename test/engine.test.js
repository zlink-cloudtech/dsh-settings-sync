import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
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

test('a file the repository does not carry is kept, never deleted', async () => {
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

  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.deepEqual(download.keptLocal, ['pnpm-workspace.yaml'])
  const kept = await readFile(path.join(deviceB.profileDir, 'pnpm-workspace.yaml'), 'utf8')
  assert.match(kept, /packages:/, 'the local copy stays in place')
  assert.match(await readFile(path.join(deviceB.profileDir, 'cordis.patch.yml'), 'utf8'), /agent-default-model/)
})
