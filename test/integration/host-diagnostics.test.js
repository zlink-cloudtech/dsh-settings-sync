import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { call, startPlugin } from '../support/host.js'
import { makeProfile } from '../support/profile.js'

const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))

async function setup(t, label = 'host-diagnostics') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** A profile with the plugin applied, cleaned up with the test. */
async function start(t, root, name, seed, options = {}) {
  const profile = await makeProfile(root, name, seed)
  const harness = await startPlugin({ ...profile, name: 'web' }, {}, options)
  t.after(() => harness.dispose())
  return { profile, harness }
}

/** A launcher anchor naming the DSH version the fake Host is running. */
async function dshAnchor(root, version = '0.2.3-alpha.3') {
  const anchor = path.join(root, `dsh-${version}.json`)
  await writeFile(anchor, `${JSON.stringify({ name: '@deepseek-ai/dsh', version }, null, 2)}\n`, 'utf8')
  return anchor
}

test('diagnostics returns a whitelisted snapshot naming this plugin and the running DSH version', async (t) => {
  const root = await setup(t)
  const anchor = await dshAnchor(root, '0.2.5-beta.1')
  const { harness } = await start(t, root, 'device-a', {}, { installAnchor: anchor })

  const result = await call(harness, 'diagnostics')
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  const { fields } = result.body.data
  assert.equal(fields.dshVersion, '0.2.5-beta.1')
  assert.match(fields.os, new RegExp(process.platform))
  assert.equal(typeof fields.nodeVersion, 'string')
  assert.equal(fields.launcher, 'cli')
  assert.equal(fields.profileName, 'web')
  assert.equal(fields.remoteConfigured, false)
})

test("diagnostics reports this bundle's own package version and issue URL from its manifest", async (t) => {
  const root = await setup(t)
  const { harness } = await start(t, root, 'device-b')

  const result = await call(harness, 'diagnostics')
  const { fields, issuesUrl } = result.body.data
  assert.equal(fields.pluginVersion, manifest.version)
  assert.equal(issuesUrl, 'https://github.com/zlink-cloudtech/dsh-settings-sync/issues/new')
})

test('diagnostics never exposes the profile path, the repository URL, or a device identifier', async (t) => {
  const root = await setup(t)
  const { profile, harness } = await start(t, root, 'device-secret')
  await call(harness, 'saveConfig', { repoUrl: 'https://x-access-token:ghp_abcdefghijklmnopqrstuvwxyz@github.com/me/dsh-config.git', branch: 'main' })

  const result = await call(harness, 'diagnostics')
  const serialized = JSON.stringify(result.body.data)
  assert.doesNotMatch(serialized, /ghp_[A-Za-z0-9]+/, 'the repository token never reaches the report')
  assert.doesNotMatch(serialized, /dsh-config\.git/, 'the repository URL never reaches the report')
  const escapedHome = profile.home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.doesNotMatch(serialized, new RegExp(escapedHome), 'the absolute profile path never reaches the report')
  assert.doesNotMatch(serialized, new RegExp(os.userInfo().username), 'the local username never reaches the report')
  assert.equal(result.body.data.fields.remoteConfigured, true, 'the fact that a remote is configured is still reported')
})

test('diagnostics does not write the profile or its own state', async (t) => {
  const root = await setup(t)
  const { profile, harness } = await start(t, root, 'device-readonly')
  const statePath = path.join(profile.home, 'settings-sync', 'state.json')
  await assert.rejects(readFile(statePath, 'utf8'), 'nothing has persisted state yet')

  await call(harness, 'diagnostics')
  await assert.rejects(readFile(statePath, 'utf8'), 'reading diagnostics alone never creates state.json')

  // Once a configuration is actually saved, diagnostics must not change it.
  await call(harness, 'saveConfig', { repoUrl: '', branch: 'main', autoPush: true })
  const before = await readFile(statePath, 'utf8')
  await call(harness, 'diagnostics')
  const after = await readFile(statePath, 'utf8')
  assert.equal(after, before, 'reading diagnostics leaves already-persisted state untouched')
})

test('scanReport flags a credential-shaped report and leaves a clean one alone', async (t) => {
  const root = await setup(t)
  const { harness } = await start(t, root, 'device-scan')

  const clean = await call(harness, 'scanReport', { text: 'The sync button does nothing when I click it.' })
  assert.equal(clean.status, 200)
  assert.equal(clean.body.ok, true)
  assert.deepEqual(clean.body.data.findings, [])

  const dirty = await call(harness, 'scanReport', { text: `token: ${'m'.repeat(24)}` })
  assert.equal(dirty.body.ok, true)
  assert.equal(dirty.body.data.findings.length, 1)
  assert.equal(dirty.body.data.findings[0].kind, 'inline-credential')
  assert.doesNotMatch(JSON.stringify(dirty.body.data.findings), /m{20,}/, 'the finding preview is masked, not the raw value')
})
