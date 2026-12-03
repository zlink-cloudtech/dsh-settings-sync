import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { createEngine } from '../../lib/engine.js'
import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B, packageJson, pluginManifest } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { makeBareRemote, remoteShow, syncRepoDir } from '../support/remote.js'

async function setup(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  return { root, remote }
}

/** A second engine on one device's profile, running another DSH version. */
function engineAt(device, options) {
  return createEngine({
    home: device.home,
    profileName: 'web',
    profileDir: device.profileDir,
    deviceId: 'device-b',
    platform: 'linux',
    arch: 'x64',
    ...options,
  })
}

/** Rewrite one committed repository file, keeping the public history linear. */
function amendRepoFile(device, rel, transform) {
  const repo = syncRepoDir(device)
  const current = execFileSync('git', ['-C', repo, 'show', `HEAD:${rel}`], { encoding: 'utf8' })
  const next = transform(current)
  const absolute = path.join(repo, ...rel.split('/'))
  return { repo, absolute, next }
}

async function amendManifest(device, transform) {
  const { repo, absolute, next } = amendRepoFile(device, 'manifest.json', transform)
  await writeFile(absolute, next, 'utf8')
  execFileSync('git', ['-C', repo, 'add', 'manifest.json'])
  execFileSync('git', ['-C', repo, 'commit', '--amend', '--no-edit', '--no-verify'])
}

test('an upload records the plugin requirements the snapshot installs', async (t) => {
  const { root, remote } = await setup(t, 'compat-record')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-context': '0.90.0' },
      bundles: ['dsh-context'],
      plugins: [pluginManifest('dsh-context', '0.90.0', { enginesDsh: '^0.2.2' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const manifest = JSON.parse(remoteShow(remote, 'main', 'manifest.json'))
  assert.equal(manifest.schemaVersion, 3)
  assert.equal(manifest.compatibility.schemaVersion, 1)
  assert.equal(manifest.compatibility.runtimeVersion, '0.2.3-alpha.3')
  assert.equal(manifest.compatibility.platform, 'linux')
  assert.deepEqual(manifest.compatibility.plugins.map((plugin) => plugin.name), ['dsh-context'])
  assert.equal(manifest.compatibility.plugins[0].enginesDsh, '^0.2.2')
  assert.equal(manifest.compatibility.plugins[0].bundle, true)
})

test('history marks a version compatible or conflicting against this device DSH', async (t) => {
  const { root, remote } = await setup(t, 'compat-history')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-context': '0.90.0' },
      bundles: ['dsh-context'],
      plugins: [pluginManifest('dsh-context', '0.90.0', { enginesDsh: '^0.2.2' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const sameRuntime = await device.engine.history()
  assert.equal(sameRuntime.versions[0].compatibility.status, 'ok')
  assert.equal(sameRuntime.versions[0].compatibility.runtimeVersion, '0.2.3-alpha.3')

  const newer = engineAt(device, { dshVersion: '0.3.0' })
  const newerRuntime = await newer.history()
  assert.equal(newerRuntime.versions[0].compatibility.status, 'conflict')
  assert.equal(newerRuntime.versions[0].compatibility.reasons[0].plugin, 'dsh-context')
  assert.equal(newerRuntime.versions[0].compatibility.reasons[0].requirement, 'engines.dsh')
})

test('a download and a restore refuse a conflicting version until the risk is accepted', async (t) => {
  const { root, remote } = await setup(t, 'compat-consent')
  const author = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
      patch: PATCH_A,
    },
    { dshVersion: '0.3.0' },
  )
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)
  const conflicting = (await author.engine.history()).versions[0]

  await writeProfile(author, 'package.json', packageJson({ 'dsh-new': '2.0.0' }, ['dsh-new']))
  for (const plugin of [{ name: 'dsh-new', version: '2.0.0', engines: { dsh: '^0.2.2' } }]) {
    const dir = path.join(author.profileDir, 'node_modules', plugin.name)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'package.json'), `${JSON.stringify(plugin, null, 2)}\n`, 'utf8')
  }
  await writeProfile(author, 'cordis.patch.yml', PATCH_B)
  assert.equal((await author.engine.push()).ok, true)
  assert.equal((await author.engine.history()).versions.length, 2)

  const reader = await makeDevice(root, 'device-b', {}, { dshVersion: '0.2.3-alpha.3' })
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  const check = await reader.engine.pull({ dryRun: true })
  assert.equal(check.ok, true)
  assert.equal(check.compatibility.status, 'ok', 'the branch tip uses a plugin this DSH accepts')
  assert.equal(check.diff.some((row) => row.file === 'package.json'), true)

  const before = await readProfile(reader, 'package.json')
  const refusedDownload = await reader.engine.pull({ confirm: true })
  assert.equal(refusedDownload.ok, true, 'the tip itself is compatible, so this download applies')
  assert.notEqual(await readProfile(reader, 'package.json'), before)

  const readerHistory = await reader.engine.history()
  assert.equal(readerHistory.versions[1].compatibility.status, 'conflict', 'the fetched older version carries its own verdict')

  const preview = await reader.engine.restoreVersion(conflicting.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.equal(preview.compatibility.status, 'conflict')
  assert.deepEqual(preview.willWrite.sort(), ['cordis.patch.yml', 'package.json'])

  const stillCompatible = await readProfile(reader, 'cordis.patch.yml')
  const refusedRestore = await reader.engine.restoreVersion(conflicting.hash, { confirm: true })
  assert.equal(refusedRestore.ok, false)
  assert.equal(refusedRestore.blocked, 'compatibility')
  assert.equal(refusedRestore.reason, 'incompatible-plugins')
  assert.equal(await readProfile(reader, 'cordis.patch.yml'), stillCompatible, 'nothing is written before the force consent')

  const restored = await reader.engine.restoreVersion(conflicting.hash, { confirm: true, acceptCompatibility: true })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(restored.compatibility.status, 'conflict')
  assert.match(await readProfile(reader, 'cordis.patch.yml'), /agent-default-model/)
})

test('the branch tip refuses a download whose recorded plugins this DSH rejects', async (t) => {
  const { root, remote } = await setup(t, 'compat-pull')
  const author = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { dshVersion: '0.3.0' },
  )
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)

  const reader = await makeDevice(root, 'device-b', {}, { dshVersion: '0.2.3-alpha.3' })
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const check = await reader.engine.pull({ dryRun: true })
  assert.equal(check.ok, true)
  assert.equal(check.compatibility.status, 'conflict')

  const before = await readProfile(reader, 'package.json')
  const refused = await reader.engine.pull({ confirm: true })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'compatibility')
  assert.equal(await readProfile(reader, 'package.json'), before, 'a refused download leaves the profile alone')

  const applied = await reader.engine.pull({ confirm: true, acceptCompatibility: true })
  assert.equal(applied.ok, true, applied.message)
  assert.equal(applied.compatibility.status, 'conflict')
  assert.equal(JSON.parse(await readProfile(reader, 'package.json')).dependencies['dsh-old'], '1.0.0')
})

test('a conflicting version that only changes the patch layer does not need the force consent', async (t) => {
  const { root, remote } = await setup(t, 'compat-patch-only')
  const author = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
      patch: PATCH_A,
    },
    { dshVersion: '0.3.0' },
  )
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)
  const first = (await author.engine.history()).versions[0]
  await writeProfile(author, 'cordis.patch.yml', PATCH_B)
  assert.equal((await author.engine.push()).ok, true)

  const reader = await makeDevice(root, 'device-b', {}, { dshVersion: '0.2.3-alpha.3' })
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await reader.engine.pull({ confirm: true, acceptCompatibility: true })).ok, true)

  const preview = await reader.engine.restoreVersion(first.hash, { dryRun: true })
  assert.equal(preview.compatibility.status, 'conflict')
  assert.deepEqual(preview.willWrite, ['cordis.patch.yml'], 'the package files already match the version')

  const restored = await reader.engine.restoreVersion(first.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.match(await readProfile(reader, 'cordis.patch.yml'), /agent-default-model/)
})

test('status exposes a conflicting branch tip before anything is applied', async (t) => {
  const { root, remote } = await setup(t, 'compat-status')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const status = await device.engine.status()
  assert.equal(status.compatibility.status, 'conflict')
  assert.equal(status.compatibility.reasons[0].plugin, 'dsh-old')
})

test('a plugin restricted to another operating system is reported as a platform conflict', async (t) => {
  const { root, remote } = await setup(t, 'compat-platform')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-windows': '1.0.0' },
      bundles: ['dsh-windows'],
      plugins: [pluginManifest('dsh-windows', '1.0.0', { enginesDsh: '^0.2.2', os: ['win32'] })],
    },
    { dshVersion: '0.2.3-alpha.3', platform: 'linux' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const version = (await device.engine.history()).versions[0]
  assert.equal(version.compatibility.status, 'conflict')
  assert.equal(version.compatibility.reasons[0].kind, 'platform')
  assert.equal(version.compatibility.reasons[0].requirement, 'os')
})

test('a patch-row dependency that declares DSH requirements is checked without being a bundle', async (t) => {
  const { root, remote } = await setup(t, 'compat-row-plugin')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-row-helper': '1.0.0', 'plain-library': '2.0.0' },
      bundles: [],
      patch: '# a row that inserts a package outside the bundle list\n- id: row-helper\n  name: dsh-row-helper\n',
      plugins: [
        pluginManifest('dsh-row-helper', '1.0.0', { enginesDsh: '>=0.3.0' }),
        pluginManifest('plain-library', '2.0.0'),
      ],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const manifest = JSON.parse(remoteShow(remote, 'main', 'manifest.json'))
  assert.deepEqual(manifest.compatibility.plugins.map((plugin) => plugin.name), ['dsh-row-helper'])
  const version = (await device.engine.history()).versions[0]
  assert.equal(version.compatibility.status, 'conflict')
  assert.equal(version.compatibility.reasons[0].plugin, 'dsh-row-helper')
})

test('a local exact-version exemption turns a recorded conflict into compatible', async (t) => {
  const { root, remote } = await setup(t, 'compat-exemption')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  assert.equal((await device.engine.history()).versions[0].compatibility.status, 'conflict')

  await writeFile(
    path.join(device.profileDir, 'compatibility.json'),
    `${JSON.stringify({ 'dsh-old@1.0.0': ['0.2.3-alpha.3'] }, null, 2)}\n`,
    'utf8',
  )
  assert.equal((await device.engine.history()).versions[0].compatibility.status, 'ok')
})

test('a version that predates compatibility records is checked from the local plugin at the pinned version', async (t) => {
  const { root, remote } = await setup(t, 'compat-legacy')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  await amendManifest(device, (text) => {
    const manifest = JSON.parse(text)
    delete manifest.compatibility
    return `${JSON.stringify(manifest, null, 2)}\n`
  })

  const version = (await device.engine.history()).versions[0]
  assert.equal(version.compatibility.status, 'conflict')
  assert.equal(version.compatibility.source, 'local')
  assert.equal(version.compatibility.reasons[0].plugin, 'dsh-old')
})

test('a version whose installed plugin differs from the lockfile stays unverifiable', async (t) => {
  const { root, remote } = await setup(t, 'compat-mismatch')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '0.9.0', { enginesDsh: '>=0.3.0' })],
      lockfile: `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      dsh-old:\n        specifier: 1.0.0\n        version: 1.0.0\n`,
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const manifest = JSON.parse(remoteShow(remote, 'main', 'manifest.json'))
  assert.equal(manifest.compatibility.plugins[0].versionMismatch, true)
  const version = (await device.engine.history()).versions[0]
  assert.equal(version.compatibility.status, 'unknown')
  assert.deepEqual(version.compatibility.unresolved, ['dsh-old'])

  const preview = await device.engine.restoreVersion(version.hash, { dryRun: true })
  assert.equal(preview.compatibility.status, 'unknown')
})

test('an installed plugin outside the dependency range stays unverifiable', async (t) => {
  const { root, remote } = await setup(t, 'compat-spec')
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '^1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '0.9.0', { enginesDsh: '>=0.3.0' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const manifest = JSON.parse(remoteShow(remote, 'main', 'manifest.json'))
  assert.equal(manifest.compatibility.plugins[0].versionMismatch, true)
  assert.equal((await device.engine.history()).versions[0].compatibility.status, 'unknown')
})
