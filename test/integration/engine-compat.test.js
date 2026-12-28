import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { createEngine } from '../../lib/engine.js'
import { createRegistryLookup } from '../../lib/registry.js'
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
  assert.equal(manifest.compatibility.schemaVersion, 2)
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
  assert.deepEqual(manifest.compatibility.plugins.map((plugin) => plugin.name), ['dsh-row-helper', 'plain-library'])
  assert.equal(manifest.compatibility.plugins[1].referenced, false)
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

test('a version-one record is supplemented with an exact locked alias from an optional dependency', async (t) => {
  const { root, remote } = await setup(t, 'compat-legacy-alias')
  const device = await makeDevice(root, 'device-a', { deps: {}, bundles: [] })
  await writeProfile(device, 'package.json', JSON.stringify({
    dependencies: { 'plain-lib': '1.0.0' },
    devDependencies: { 'dev-tool': '1.0.0' },
    optionalDependencies: { 'vendor-alias': 'npm:@vendor/plugin@^1.0.0' },
    dsh: { profile: { bundles: [] } },
  }))
  await writeProfile(device, 'pnpm-lock.yaml', [
    "lockfileVersion: '9.0'", 'importers:', '  .:', '    optionalDependencies:',
    '      vendor-alias:', "        specifier: 'npm:@vendor/plugin@^1.0.0'",
    "        version: '@vendor/plugin@1.2.3(peer@2.0.0)'", '  ignored:',
    '    optionalDependencies:', '      vendor-alias:', "        version: '@vendor/plugin@9.9.9'", '',
  ].join('\n'))
  for (const [key, manifest] of [
    ['plain-lib', pluginManifest('plain-lib', '1.0.0')],
    ['dev-tool', pluginManifest('dev-tool', '1.0.0')],
    ['vendor-alias', pluginManifest('@vendor/plugin', '1.2.3', { enginesDsh: '>=0.3.0' })],
  ]) {
    const directory = path.join(device.profileDir, 'node_modules', key)
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest))
  }
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const record = JSON.parse(remoteShow(remote, 'main', 'manifest.json')).compatibility
  assert.deepEqual(record.plugins.map((row) => [row.dependency, row.section, row.name]), [
    ['dev-tool', 'devDependencies', 'dev-tool'],
    ['plain-lib', 'dependencies', 'plain-lib'],
    ['vendor-alias', 'optionalDependencies', '@vendor/plugin'],
  ])
  await amendManifest(device, (text) => {
    const manifest = JSON.parse(text)
    manifest.compatibility = { schemaVersion: 1, plugins: [] }
    return JSON.stringify(manifest)
  })
  const registry = { manifest: async () => assert.fail('history never queries a registry') }
  const engine = engineAt(device, { dshVersion: '0.2.3-alpha.3', registry })
  const result = (await engine.history()).versions[0].compatibility
  assert.equal(result.status, 'conflict')
  assert.deepEqual(result.reasons.map((reason) => [reason.plugin, reason.version]), [['@vendor/plugin', '1.2.3']])
  await writeFile(path.join(device.profileDir, 'compatibility.json'), JSON.stringify({ '@vendor/plugin@1.2.3': ['0.2.3-alpha.3'] }))
  assert.equal((await engine.history()).versions[0].compatibility.status, 'ok')
})

test('a restore resolves an exact legacy dependency through the registry before writing the profile', async (t) => {
  const { root, remote } = await setup(t, 'compat-legacy-registry')
  const device = await makeDevice(root, 'device-a', { deps: { 'old-plugin': '1.0.0' }, bundles: [] })
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await amendManifest(device, (text) => {
    const manifest = JSON.parse(text)
    manifest.compatibility = { schemaVersion: 1, plugins: [] }
    return JSON.stringify(manifest)
  })
  const queries = []
  const registry = {
    async manifest(name, version) {
      queries.push([name, version])
      return pluginManifest(name, version, { enginesDsh: '>=0.3.0' })
    },
    async versions() { return [] },
  }
  const engine = engineAt(device, { dshVersion: '0.2.3-alpha.3', registry })
  const { hash, compatibility } = (await engine.history()).versions[0]
  assert.equal(compatibility.status, 'unknown')
  assert.deepEqual(queries, [], 'listing unavailable metadata leaves the registry idle')
  const before = packageJson({}, [])
  await writeProfile(device, 'package.json', before)
  const result = await engine.restoreVersion(hash, { confirm: true, force: true })
  assert.equal(result.compatibility.status, 'conflict')
  assert.equal(result.blocked, 'compatibility')
  assert.deepEqual(queries, [['old-plugin', '1.0.0']])
  assert.equal(await readProfile(device, 'package.json'), before, 'a refused registry conflict leaves the profile unchanged')
})

test('a bundle component records the owning direct dependency and is checked on another device', async (t) => {
  const { root, remote } = await setup(t, 'compat-bundle-component')
  const bundle = { ...pluginManifest('custom-bundle', '1.0.0'), dsh: { bundle: { patch: 'bundle.yml' } } }
  const author = await makeDevice(root, 'device-a', {
    deps: { 'custom-bundle': '1.0.0' }, bundles: ['custom-bundle'], plugins: [bundle],
  })
  const engine = engineAt(author, {
    dshVersion: '0.3.0',
    readBundleComponents: async (manifest, directory) => {
      assert.equal(manifest.name, bundle.name)
      assert.equal(path.basename(directory), bundle.name)
      return [pluginManifest('actual-component', '2.1.0', { enginesDsh: '^0.3.0' })]
    },
  })
  await engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await engine.push()).ok, true)
  const record = JSON.parse(remoteShow(remote, 'main', 'manifest.json')).compatibility
  assert.deepEqual(record.plugins.filter((row) => row.component).map((row) => [row.owner, row.name]), [
    ['custom-bundle', 'actual-component'],
  ])
  const reader = await makeDevice(root, 'device-b')
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const result = await reader.engine.pull({ dryRun: true })
  assert.equal(result.compatibility.status, 'conflict')
  assert.deepEqual(result.compatibility.reasons.map((reason) => reason.plugin), ['actual-component'])
})

test('a linked dependency available to the author is a source conflict on a device without the path', async (t) => {
  const { root, remote } = await setup(t, 'compat-link')
  const author = await makeDevice(root, 'device-a', { deps: { 'local-plugin': 'link:../local' }, bundles: [] })
  const directory = path.resolve(author.profileDir, '../local')
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(pluginManifest('local-plugin', '1.0.0')))
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)
  assert.equal((await author.engine.history()).versions[0].compatibility.status, 'ok')
  const reader = await makeDevice(root, 'device-b')
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const result = await reader.engine.pull({ dryRun: true })
  assert.equal(result.compatibility.status, 'conflict')
  assert.deepEqual(result.compatibility.reasons.map((reason) => [reason.kind, reason.plugin]), [['source', 'local-plugin']])
  assert.doesNotMatch(result.compatibility.reasons[0].detail, /\.\.\//, 'source details omit machine-specific paths')
})

test('registry metadata requests are scoped to the profile and reuse an exact lookup', async (t) => {
  const root = await makeRoot('compat-registry')
  t.after(() => cleanupRoot(root, t))
  const executable = path.join(root, 'registry.mjs')
  const log = path.join(root, 'registry.log')
  await writeFile(executable, [
    "import { appendFileSync } from 'node:fs'",
    "const [, , log, command, spec, ...fields] = process.argv",
    "appendFileSync(log, JSON.stringify({ cwd: process.cwd(), command, spec, fields }) + '\\n')",
    "const response = fields.includes('versions') ? ['1.2.3', 'next'] : [{ name: '@vendor/plugin', version: '1.2.3' }]",
    'process.stdout.write(JSON.stringify(response))',
  ].join('\n'))
  const registry = createRegistryLookup(root, { command: process.execPath, args: [executable, log] })
  const manifest = { name: '@vendor/plugin', version: '1.2.3' }
  assert.deepEqual(await Promise.all([
    registry.manifest('@vendor/plugin', '1.2.3'), registry.manifest('@vendor/plugin', '1.2.3'),
  ]), [manifest, manifest])
  assert.deepEqual(await registry.versions('@vendor/plugin'), ['1.2.3'])
  assert.equal(await registry.manifest('file:../plugin', '1.2.3'), undefined)
  assert.equal(await registry.manifest('@vendor/plugin', 'latest'), undefined)
  const queries = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(queries.map((query) => [query.command, query.spec]), [
    ['view', '@vendor/plugin@1.2.3'], ['view', '@vendor/plugin'],
  ])
  const profileDir = await realpath(root)
  assert.equal(queries.every((query) => path.resolve(query.cwd) === profileDir && query.fields.includes('--json')), true)
})
