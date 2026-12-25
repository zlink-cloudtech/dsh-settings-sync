import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createEngine } from '../../lib/engine.js'
import { cleanupRoot, makeRoot } from '../support/env.js'
import { packageJson, pluginManifest } from '../support/fixtures.js'
import { makeDevice, readProfile } from '../support/profile.js'
import { makeBareRemote, remoteShow } from '../support/remote.js'

/** A patch that loads the incompatible plugin as its own row. */
const PATCH_OLD = `# profile patch
- id: old-plugin
  name: dsh-old
- id: agent-default-model
  config:
    provider: magpie
`

/**
 * A registry stand-in: package versions and their manifests, plus a log of
 * what was asked, so a test can tell the lookup apart from a cached verdict.
 */
function fakeRegistry(packages) {
  const asked = []
  return {
    asked,
    versions: async (name) => {
      asked.push(['versions', name])
      return packages[name] === undefined ? undefined : Object.keys(packages[name])
    },
    manifest: async (name, version) => {
      asked.push(['manifest', name, version])
      return packages[name]?.[version]
    },
  }
}

/** An engine for the reading device with injected repair facilities. */
function readerEngine(device, extra = {}) {
  return createEngine({
    home: device.home,
    profileName: 'web',
    profileDir: device.profileDir,
    deviceId: 'device-b',
    dshVersion: '0.2.3-alpha.3',
    platform: 'linux',
    arch: 'x64',
    ...extra,
  })
}

/** One uploader whose snapshot names a plugin 0.2.3-alpha.3 refuses, and one reader. */
async function conflictLab(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  const author = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-old': '1.0.0', 'dsh-context': '0.90.0' },
      bundles: ['dsh-old', 'dsh-context'],
      plugins: [
        pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' }),
        pluginManifest('dsh-context', '0.90.0', { enginesDsh: '>=0.2.0' }),
      ],
      patch: PATCH_OLD,
    },
    { dshVersion: '0.3.0' },
  )
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)
  const reader = await makeDevice(root, 'device-b', {}, { dshVersion: '0.2.3-alpha.3' })
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  return { root, remote, author, reader }
}

const REGISTRY = {
  'dsh-old': {
    '1.0.0': { name: 'dsh-old', version: '1.0.0', engines: { dsh: '>=0.3.0' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } },
    '0.9.0': { name: 'dsh-old', version: '0.9.0', engines: { dsh: '^0.2.2' }, dsh: { bundle: { patch: 'cordis.patch.yml' } } },
  },
  '@deepseek-ai/dsh': { '0.2.3-alpha.3': {}, '0.3.0': {}, '0.3.1': {} },
}

test('a conflicting download offers a compatible plugin release, removal, and a DSH version that accepts it', async (t) => {
  const { reader } = await conflictLab(t, 'repair-offer')
  const registry = fakeRegistry(REGISTRY)
  const engine = readerEngine(reader, { registry, runtimeSwitch: (version) => ({ version, kind: 'web', command: 'npm install -g @deepseek-ai/dsh@' + version }) })

  const before = await readProfile(reader, 'package.json')
  const refused = await engine.pull({ confirm: true })
  assert.equal(refused.blocked, 'compatibility')
  assert.equal(await readProfile(reader, 'package.json'), before, 'an offer writes nothing')
  const old = refused.repair.packages.find((entry) => entry.name === 'dsh-old')
  assert.deepEqual(old.choices.map((choice) => choice.action), ['replace', 'remove'], 'no exemption without a Host that can grant one')
  assert.equal(old.choices[0].version, '0.9.0', 'the nearest release this DSH accepts')
  assert.equal(refused.repair.runtime.version, '0.3.1', 'the newest DSH release every plugin accepts')
  assert.match(refused.repair.runtime.command, /@deepseek-ai\/dsh@0\.3\.1$/)
  assert.equal(typeof refused.repair.token, 'string')
})

test('a chosen replacement installs the compatible release on this device only', async (t) => {
  const { reader, remote } = await conflictLab(t, 'repair-replace')
  let installs = 0
  const engine = readerEngine(reader, { registry: fakeRegistry(REGISTRY) })
  const offer = await engine.pull({ confirm: true })
  const remoteBefore = remoteShow(remote, 'main', 'profiles/web/package.json')

  const repaired = await engine.pull({
    confirm: true,
    repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'replace', version: '0.9.0' }] },
    installRunner: async () => { installs += 1; return { ok: true } },
  })
  assert.equal(repaired.ok, true, repaired.message)
  assert.equal(repaired.localOnly, true)
  assert.equal(installs, 1)
  const written = JSON.parse(await readProfile(reader, 'package.json'))
  assert.equal(written.dependencies['dsh-old'], '0.9.0', 'the profile pins the compatible release')
  assert.equal(written.dependencies['dsh-context'], '0.90.0', 'other plugins are left as the snapshot names them')
  assert.match(await readProfile(reader, 'cordis.patch.yml'), /dsh-old/, 'a replaced plugin keeps its patch row')
  assert.equal(remoteShow(remote, 'main', 'profiles/web/package.json'), remoteBefore, 'the remote keeps the uploaded versions')

  const status = await engine.status()
  assert.ok(status.diff.some((row) => row.file === 'package.json' && row.status !== 'same'), 'the repair is a local edit waiting for an upload')
})

test('a chosen removal drops the dependency, its bundle selection and the patch rows that load it', async (t) => {
  const { reader } = await conflictLab(t, 'repair-remove')
  const engine = readerEngine(reader, { registry: fakeRegistry({}) })
  const offer = await engine.pull({ confirm: true })
  const old = offer.repair.packages.find((entry) => entry.name === 'dsh-old')
  assert.deepEqual(old.choices.map((choice) => choice.action), ['remove'], 'without a compatible release only removal is offered')
  assert.equal(offer.repair.runtime, undefined, 'no DSH release is promised when none can be read')

  const repaired = await engine.pull({ confirm: true, repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'remove' }] } })
  assert.equal(repaired.ok, true, repaired.message)
  const written = JSON.parse(await readProfile(reader, 'package.json'))
  assert.equal(written.dependencies['dsh-old'], undefined)
  assert.deepEqual(written.dsh.profile.bundles, ['dsh-context'])
  const patch = await readProfile(reader, 'cordis.patch.yml')
  assert.doesNotMatch(patch, /dsh-old/, 'the row that loads the removed plugin is gone')
  assert.match(patch, /agent-default-model/, 'unrelated rows stay')
})

test('a repair chosen against other inputs, or an incomplete one, is refused without writing', async (t) => {
  const { reader } = await conflictLab(t, 'repair-stale')
  const engine = readerEngine(reader, { registry: fakeRegistry(REGISTRY) })
  const offer = await engine.pull({ confirm: true })
  const before = await readProfile(reader, 'package.json')

  const stale = await engine.pull({ confirm: true, repair: { token: 'not-the-token', choices: [{ name: 'dsh-old', action: 'remove' }] } })
  assert.equal(stale.blocked, 'repair-stale')
  assert.equal(typeof stale.repair?.token, 'string', 'a stale answer carries fresh options')

  const missing = await engine.pull({ confirm: true, repair: { token: offer.repair.token, choices: [] } })
  assert.equal(missing.blocked, 'repair-invalid')

  const forged = await engine.pull({ confirm: true, repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'replace', version: '9.9.9' }] } })
  assert.equal(forged.blocked, 'repair-invalid', 'only an offered release is accepted')
  assert.equal(await readProfile(reader, 'package.json'), before)
})

test('an exemption is offered only when the Host can grant it and is granted before anything is written', async (t) => {
  const { reader } = await conflictLab(t, 'repair-exempt')
  const granted = []
  const engine = readerEngine(reader, {
    registry: fakeRegistry({}),
    grantExemption: async (identity, runtime) => { granted.push([identity, runtime]); return { ok: true } },
  })
  const offer = await engine.pull({ confirm: true })
  const old = offer.repair.packages.find((entry) => entry.name === 'dsh-old')
  assert.deepEqual(old.choices.map((choice) => choice.action), ['remove', 'exempt'])

  const repaired = await engine.pull({ confirm: true, repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'exempt' }] } })
  assert.equal(repaired.ok, true, repaired.message)
  assert.deepEqual(granted, [['dsh-old@1.0.0', '0.2.3-alpha.3']])
  assert.equal(JSON.parse(await readProfile(reader, 'package.json')).dependencies['dsh-old'], '1.0.0', 'an exemption keeps the snapshot as it is')
})

test('a failed exemption grant stops the apply before the first write', async (t) => {
  const { reader } = await conflictLab(t, 'repair-exempt-fail')
  const engine = readerEngine(reader, { registry: fakeRegistry({}), grantExemption: async () => ({ ok: false, message: 'denied' }) })
  const offer = await engine.pull({ confirm: true })
  const before = await readProfile(reader, 'package.json')
  const result = await engine.pull({ confirm: true, repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'exempt' }] } })
  assert.equal(result.blocked, 'exemption-failed')
  assert.match(result.message, /denied/)
  assert.equal(await readProfile(reader, 'package.json'), before)
})

test('an install DSH refuses restores the configuration and names the refused plugin', async (t) => {
  const { reader } = await conflictLab(t, 'repair-install-fail')
  const engine = readerEngine(reader, { registry: fakeRegistry(REGISTRY) })
  const offer = await engine.pull({ confirm: true })
  const beforePackage = await readProfile(reader, 'package.json')
  const beforePatch = await readProfile(reader, 'cordis.patch.yml')
  const log = 'dsh: installation rejected: Plugin @deepseek-ai/dsh-hook-protocol@0.2.3-alpha.3 is incompatible with dsh 0.3.0-rc.3: '
    + 'requirements {"@deepseek-ai/dsh-shell":"0.2.3-alpha.3"}. Running it may cause crashes or data loss.'
  let calls = 0
  const result = await engine.pull({
    confirm: true,
    repair: { token: offer.repair.token, choices: [{ name: 'dsh-old', action: 'replace', version: '0.9.0' }] },
    installRunner: async () => { calls += 1; return calls === 1 ? { ok: false, log } : { ok: true } },
  })
  assert.equal(result.ok, false)
  assert.equal(result.blocked, 'install-failed')
  assert.equal(result.rolledBack, true)
  assert.deepEqual(result.incompatible.map((entry) => entry.name + '@' + entry.version), ['@deepseek-ai/dsh-hook-protocol@0.2.3-alpha.3'])
  assert.equal(result.incompatible[0].requirements['@deepseek-ai/dsh-shell'], '0.2.3-alpha.3')
  assert.equal(await readProfile(reader, 'package.json'), beforePackage, 'the package list is back')
  assert.equal(await readProfile(reader, 'cordis.patch.yml'), beforePatch, 'the patch layer is back as well')
  assert.equal(calls, 2, 'the restored package list is installed again')

  const again = await engine.pull({ dryRun: true })
  assert.ok(again.diff.some((row) => row.file === 'package.json'), 'the download is still waiting to be applied')
})

test('the startup check and the status poll never ask the registry', async (t) => {
  const { reader } = await conflictLab(t, 'repair-offline')
  const registry = fakeRegistry(REGISTRY)
  const engine = readerEngine(reader, { registry })
  await engine.pull({ dryRun: true })
  await engine.status()
  await engine.history()
  assert.deepEqual(registry.asked, [])
})

test('a dependency nothing names as a bundle or row still decides the verdict', async (t) => {
  const root = await makeRoot('repair-plain-dep')
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  const author = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-context': '0.90.0', 'dsh-hook-protocol': '0.2.3-alpha.3' },
      bundles: ['dsh-context'],
      plugins: [
        pluginManifest('dsh-context', '0.90.0', { enginesDsh: '>=0.2.0' }),
        { name: 'dsh-hook-protocol', version: '0.2.3-alpha.3', peerDependencies: { '@deepseek-ai/dsh-shell': '0.2.3-alpha.3' } },
      ],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await author.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await author.engine.push()).ok, true)
  const reader = await makeDevice(root, 'device-b', { pkg: packageJson() }, { dshVersion: '0.3.0-rc.3' })
  await reader.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const check = await reader.engine.pull({ dryRun: true })
  assert.equal(check.compatibility.status, 'conflict', 'DSH checks every direct dependency after an install')
  assert.ok(check.compatibility.reasons.some((reason) => reason.plugin === 'dsh-hook-protocol'))
})
