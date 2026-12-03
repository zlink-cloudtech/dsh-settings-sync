import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  describePlugin,
  evaluateLocal,
  evaluateRecorded,
  matchesPlatform,
} from '../../lib/compat.js'

const RUNTIME = { version: '0.2.3-alpha.3', platform: 'linux', arch: 'x64' }

/** One recorded plugin row with the fields a real upload writes. */
function plugin(overrides = {}) {
  return { name: 'dsh-demo', version: '1.0.0', bundle: true, ...overrides }
}

test('describePlugin keeps only the requirements DSH evaluates', () => {
  const described = describePlugin({
    name: 'dsh-demo',
    version: '1.2.3',
    engines: { dsh: '^0.2.2', node: '>=20' },
    peerDependencies: { '@deepseek-ai/dsh-session': '^0.2.2', react: '^18.0.0' },
    os: ['linux'],
    cpu: ['x64'],
    scripts: { postinstall: 'do-not-copy-this' },
  })
  assert.deepEqual(described, {
    name: 'dsh-demo',
    version: '1.2.3',
    enginesDsh: '^0.2.2',
    os: ['linux'],
    cpu: ['x64'],
  })
})

test('a platform list supports negation and an empty list accepts every platform', () => {
  assert.equal(matchesPlatform(undefined, 'win32'), true)
  assert.equal(matchesPlatform([], 'win32'), true)
  assert.equal(matchesPlatform(['win32'], 'darwin'), false)
  assert.equal(matchesPlatform(['!win32'], 'darwin'), true)
  assert.equal(matchesPlatform(['!win32'], 'win32'), false)
})

test('a recorded snapshot is compatible when every requirement matches this DSH', () => {
  const result = evaluateRecorded(
    { plugins: [plugin({ enginesDsh: '^0.2.2' }), plugin({ name: 'dsh-other', version: '2.0.0', peerDsh: { '@deepseek-ai/dsh-session': '^0.2.2' } })] },
    RUNTIME,
  )
  assert.equal(result.status, 'ok')
  assert.equal(result.plugins, 2)
  assert.deepEqual(result.reasons, [])
})

test('engines.dsh decides alone and a conflicting peer dependency is ignored', () => {
  const result = evaluateRecorded(
    {
      plugins: [
        plugin({
          enginesDsh: '^0.2.2',
          peerDsh: { '@deepseek-ai/dsh-settings': '^0.1.0' },
        }),
      ],
    },
    RUNTIME,
  )
  assert.equal(result.status, 'ok', 'a plugin with engines.dsh does not fall back to peers')
})

test('a plugin whose engines.dsh rejects this DSH is a conflict with details', () => {
  const result = evaluateRecorded(
    { plugins: [plugin({ name: 'dsh-old', version: '0.9.0', enginesDsh: '>=0.3.0' })] },
    RUNTIME,
  )
  assert.equal(result.status, 'conflict')
  assert.equal(result.reasons.length, 1)
  assert.equal(result.reasons[0].kind, 'version')
  assert.equal(result.reasons[0].plugin, 'dsh-old')
  assert.equal(result.reasons[0].requirement, 'engines.dsh')
  assert.match(result.reasons[0].detail, /dsh-old@0\.9\.0/)
})

test('without engines.dsh every DSH peer range must match, while workspace ranges follow the runtime', () => {
  const conflict = evaluateRecorded(
    {
      plugins: [
        plugin({
          peerDsh: {
            '@deepseek-ai/dsh-settings': '^0.1.0',
            '@deepseek-ai/dsh-session': '^0.2.2',
          },
        }),
      ],
    },
    RUNTIME,
  )
  assert.equal(conflict.status, 'conflict')
  assert.deepEqual(conflict.reasons.map((reason) => reason.requirement), ['@deepseek-ai/dsh-settings'])

  const satisfied = evaluateRecorded(
    { plugins: [plugin({ peerDsh: { '@deepseek-ai/dsh-session': 'workspace:^' } })] },
    RUNTIME,
  )
  assert.equal(satisfied.status, 'ok', 'workspace ranges mean the runtime this profile installs')
})

test('a plugin restricted to another platform is a conflict even when its version matches', () => {
  const result = evaluateRecorded({ plugins: [plugin({ enginesDsh: '^0.2.2', os: ['win32'] })] }, RUNTIME)
  assert.equal(result.status, 'conflict')
  assert.equal(result.reasons[0].kind, 'platform')
  assert.equal(result.reasons[0].requirement, 'os')
})

test('a local exemption accepts that exact plugin version on this exact DSH', () => {
  const record = { plugins: [plugin({ enginesDsh: '>=0.3.0' })] }
  const exempted = evaluateRecorded(record, RUNTIME, { 'dsh-demo@1.0.0': ['0.2.3-alpha.3'] })
  assert.equal(exempted.status, 'ok')

  const otherRuntime = evaluateRecorded(record, RUNTIME, { 'dsh-demo@1.0.0': ['0.2.0'] })
  assert.equal(otherRuntime.status, 'conflict', 'an exemption for another DSH version does not apply')
})

test('a plugin whose installed version differs from the lockfile stays unverifiable', () => {
  const result = evaluateRecorded(
    { plugins: [plugin({ versionMismatch: true, enginesDsh: '>=0.3.0' })] },
    RUNTIME,
  )
  assert.equal(result.status, 'unknown')
  assert.deepEqual(result.unresolved, ['dsh-demo'])
})

test('a malformed requirements field is a conflict instead of being ignored', () => {
  const described = describePlugin({ name: 'dsh-broken', version: '1.0.0', engines: { dsh: 42 } })
  assert.equal(described.malformed, 'engines.dsh must be a string')
  const result = evaluateRecorded({ plugins: [{ ...described, bundle: true }] }, RUNTIME)
  assert.equal(result.status, 'conflict')
  assert.equal(result.reasons[0].kind, 'malformed')
})

test('without a recorded section or a runtime version the verdict is unknown, never a false OK', () => {
  assert.equal(evaluateRecorded(undefined, RUNTIME).status, 'unknown')
  assert.equal(evaluateRecorded({ schemaVersion: 99, plugins: [] }, RUNTIME).status, 'unknown', 'a future schema is not guessed')
  assert.equal(evaluateRecorded({ plugins: [] }, { ...RUNTIME, version: undefined }).status, 'unknown')
})

test('a legacy snapshot is evaluated from local manifests only at the pinned version', async () => {
  const manifests = {
    'dsh-old': { name: 'dsh-old', version: '1.0.0', engines: { dsh: '>=0.3.0' } },
    'dsh-new': { name: 'dsh-new', version: '2.0.0', engines: { dsh: '^0.2.2' } },
  }
  const packageJson = {
    dependencies: { 'dsh-old': '1.0.0', 'dsh-new': '2.0.0' },
    dsh: { profile: { bundles: ['dsh-old', 'dsh-new'] } },
  }
  const read = async (name) => manifests[name]
  const conflict = await evaluateLocal(packageJson, { 'dsh-old': '1.0.0', 'dsh-new': '2.0.0' }, read, RUNTIME)
  assert.equal(conflict.status, 'conflict')
  assert.deepEqual(conflict.reasons.map((reason) => reason.plugin), ['dsh-old'])

  const unknown = await evaluateLocal(packageJson, { 'dsh-old': '0.9.0', 'dsh-new': '2.0.0' }, read, RUNTIME)
  assert.equal(unknown.status, 'unknown', 'a local manifest at another version cannot describe the pinned one')
  assert.deepEqual(unknown.unresolved, ['dsh-old'])
})

test('a legacy snapshot with no dependencies is compatible', async () => {
  const result = await evaluateLocal({ dependencies: {}, dsh: { profile: { bundles: [] } } }, {}, async () => undefined, RUNTIME)
  assert.equal(result.status, 'ok')
})

test('a legacy patch-row dependency with DSH requirements is checked while a plain library is skipped', async () => {
  const manifests = {
    helper: { name: 'helper', version: '1.0.0', engines: { dsh: '>=0.3.0' } },
    library: { name: 'library', version: '2.0.0' },
  }
  const result = await evaluateLocal(
    { dependencies: { helper: '1.0.0', library: '2.0.0' }, dsh: { profile: { bundles: [] } } },
    {},
    async (name) => manifests[name],
    RUNTIME,
    {},
    new Set(['helper']),
  )
  assert.equal(result.status, 'conflict')
  assert.deepEqual(result.reasons.map((reason) => reason.plugin), ['helper'])

  const unchecked = await evaluateLocal(
    { dependencies: { helper: '1.0.0', library: '2.0.0' }, dsh: { profile: { bundles: [] } } },
    {},
    async (name) => manifests[name],
    RUNTIME,
  )
  assert.equal(unchecked.status, 'ok', 'a dependency no bundle or patch row reaches is not part of the plugin surface')
})
