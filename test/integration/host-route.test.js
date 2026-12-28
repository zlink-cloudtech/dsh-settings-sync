import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { apply } from '../../index.js'
import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_B, PATCH_HOST, pluginManifest } from '../support/fixtures.js'
import { call, callRaw, startPlugin } from '../support/host.js'
import { makeProfile, readProfile, writeProfile } from '../support/profile.js'
import { makeBareRemote } from '../support/remote.js'

async function setup(t, label = 'host-route') {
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

/** The local calendar day of one instant, the way the version filter names days. */
function localDay(instant) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`
}

/** A launcher anchor naming the DSH version the fake Host is running. */
async function dshAnchor(root, version = '0.2.3-alpha.3') {
  const anchor = path.join(root, `dsh-${version}.json`)
  await writeFile(anchor, `${JSON.stringify({ name: '@deepseek-ai/dsh', version }, null, 2)}\n`, 'utf8')
  return anchor
}

test('the route answers status, persists configuration, and refuses a foreign host', async (t) => {
  const root = await setup(t)
  const { harness } = await start(t, root, 'device-a')

  const status = await call(harness, 'status')
  assert.equal(status.status, 200)
  assert.equal(status.body.ok, true)
  assert.equal(status.body.data.profile, 'web')
  assert.equal(status.body.data.config.branch, 'main')
  assert.equal(status.body.data.remote, false)
  assert.deepEqual(
    status.body.data.diff.map((row) => row.status),
    ['local-only', 'local-only', 'local-only', 'local-only'],
    'an unconfigured repository reports every file as local only',
  )

  const saved = await call(harness, 'saveConfig', { repoUrl: '/tmp/x.git', branch: 'trunk', autoPush: true })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.data.config.branch, 'trunk')
  assert.equal(saved.body.data.config.autoPush, true)

  const foreign = await call(harness, 'status', {}, { host: 'evil.example:3080', origin: 'http://evil.example:3080' })
  assert.equal(foreign.status, 403)
  assert.equal(foreign.body.ok, false)

  const crossSite = await call(harness, 'status', {}, { origin: 'http://evil.example' })
  assert.equal(crossSite.status, 403)

  const unknown = await call(harness, 'nope')
  assert.equal(unknown.status, 400)
})

test('the route exports, lists, diffs, restores and rolls back archives through one shared folder', async (t) => {
  const root = await setup(t)
  const folder = path.join(root, 'shared-archives')
  const { harness: source } = await start(t, root, 'device-export-a')
  const { profile: target, harness: destination } = await start(t, root, 'device-export-b', { patch: PATCH_B, deps: {}, bundles: [] })
  for (const harness of [source, destination]) {
    const saved = await call(harness, 'saveConfig', { archiveDir: folder })
    assert.equal(saved.body.data.config.archiveDir, folder)
  }

  const exported = await call(source, 'exportArchive')
  assert.equal(exported.status, 200)
  assert.equal(exported.body.data.ok, true, exported.body.data.message)
  assert.equal(exported.body.data.files, 5, 'the manifest and the four profile files are exported')
  assert.equal(path.dirname(exported.body.data.path), folder)

  const listed = await call(destination, 'archiveHistory', {})
  assert.deepEqual(listed.body.data.versions.map((row) => row.id), [exported.body.data.id], 'the other device sees the archive in the shared folder')
  const diff = await call(destination, 'archiveDiff', { id: exported.body.data.id })
  assert.equal(diff.body.data.ok, true, diff.body.data.message)

  const preview = await call(destination, 'restoreArchive', { id: exported.body.data.id, dryRun: true })
  assert.equal(preview.body.data.ok, true, preview.body.data.message)
  assert.match(preview.body.data.willWrite.join(','), /package\.json/)
  assert.equal(await readProfile({ profileDir: target.profileDir }, 'cordis.patch.yml'), PATCH_B)

  const applied = await call(destination, 'restoreArchive', { id: exported.body.data.id, confirm: true })
  assert.equal(applied.body.data.ok, true, applied.body.data.message)
  assert.equal(applied.body.data.action, 'restoreArchive')
  assert.notEqual(await readProfile({ profileDir: target.profileDir }, 'cordis.patch.yml'), PATCH_B)
  const undo = await call(destination, 'archiveRollback', {})
  assert.equal(undo.body.data.ok, true, undo.body.data.message)
  assert.equal(await readProfile({ profileDir: target.profileDir }, 'cordis.patch.yml'), PATCH_B)

  const refused = await call(destination, 'loadArchive', { path: path.join(root, 'missing.zip') })
  assert.equal(refused.status, 200, 'a refused load is an answer, not a transport error')
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'archive-path')

  const browsed = await call(destination, 'browseFs', { path: folder, mode: 'zip' })
  assert.deepEqual(browsed.body.data.listing.entries.map((entry) => entry.name), [exported.body.data.id])
  const browseRefused = await call(destination, 'browseFs', { path: 'relative' })
  assert.equal(browseRefused.status, 400, 'a relative browse path is refused')
})

test('the upload interval is normalised by the route and an old quiet period is migrated', async (t) => {
  const root = await setup(t)
  const { profile, harness } = await start(t, root, 'device-interval')

  const clamped = await call(harness, 'saveConfig', {
    repoUrl: '',
    branch: 'main',
    uploadIntervalValue: 0,
    uploadIntervalUnit: 'week',
  })
  assert.equal(clamped.body.data.config.uploadIntervalValue, 1, 'a value below the range becomes the shortest interval')
  assert.equal(clamped.body.data.config.uploadIntervalUnit, 'hour', 'an unknown unit becomes hours instead of being kept')

  const longest = await call(harness, 'saveConfig', {
    repoUrl: '',
    branch: 'main',
    uploadIntervalValue: 99,
    uploadIntervalUnit: 'day',
  })
  assert.equal(longest.body.data.config.uploadIntervalValue, 30, 'a month is the longest interval')
  assert.equal(longest.body.data.config.uploadIntervalUnit, 'day')

  const partial = await call(harness, 'saveConfig', { repoUrl: '', branch: 'main', dataPaths: [] })
  assert.equal(partial.body.data.config.uploadIntervalValue, 30, 'a save that names no interval keeps the stored one')
  assert.equal(partial.body.data.config.uploadIntervalUnit, 'day')

  const migrated = await call(harness, 'saveConfig', { repoUrl: '', branch: 'main', debounceMs: 3_600_000 })
  assert.equal(migrated.body.data.config.uploadIntervalValue, 1, 'the old millisecond value migrates to hours')
  assert.equal(migrated.body.data.config.uploadIntervalUnit, 'hour')

  const state = JSON.parse(await readFile(path.join(profile.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.equal(state.config.uploadIntervalValue, 1, 'the normalised value is what the Host reads back')
  assert.equal(state.config.debounceMs, undefined, 'the migrated key is gone from the stored configuration')
})

test('the API route is admitted only for an authenticated peer', async (t) => {
  const root = await setup(t)
  const { harness } = await start(t, root, 'device-admission')

  const route = harness.routes.get('/settings-sync/api')
  assert.ok(route, 'the plugin registered its API route')
  assert.equal(route.auth, 'required', 'the route declares the host admission the Settings page relies on')
})

test('the route rejects a wrong method, malformed JSON, an oversized body, and a broken origin', async (t) => {
  const root = await setup(t)
  const { harness } = await start(t, root, 'device-a')

  const get = await callRaw(harness, { method: 'GET' })
  assert.equal(get.status, 405)
  assert.equal(get.headers.allow, 'POST')

  const malformed = await callRaw(harness, { rawBody: '{not json' })
  assert.equal(malformed.status, 400)
  assert.equal(malformed.body.ok, false)

  const oversized = await callRaw(harness, {
    rawBody: JSON.stringify({ method: 'status', padding: 'x'.repeat(70 * 1024) }),
  })
  assert.equal(oversized.status, 400)
  assert.match(String(oversized.body.error), /too large/)

  const noHost = await callRaw(harness, { body: { method: 'status' }, headers: { host: undefined } })
  assert.equal(noHost.status, 403)

  const badOrigin = await callRaw(harness, { body: { method: 'status' }, headers: { origin: 'not a url' } })
  assert.equal(badOrigin.status, 403)

  for (const host of ['localhost:3080', '[::1]:3080']) {
    const allowed = await callRaw(harness, {
      body: { method: 'status' },
      headers: { host, origin: `http://${host}` },
    })
    assert.equal(allowed.status, 200, `${host} reaches the same route as the bound address`)
  }

  const sameOriginWithoutOriginHeader = await callRaw(harness, {
    body: { method: 'status' },
    headers: { origin: undefined },
  })
  assert.equal(sameOriginWithoutOriginHeader.status, 200, 'a same-host client without an Origin header is allowed')
})

test('upload then download moves configuration between two devices through the route', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const a = await start(t, root, 'device-a', { patch: PATCH_HOST })
  const b = await start(t, root, 'device-b', { patch: PATCH_B })
  for (const { harness } of [a, b]) {
    await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPull: true })
  }

  const emptyStatus = await call(a.harness, 'status')
  assert.equal(emptyStatus.body.data.hasSnapshot, false, 'an empty repository is reported as having no snapshot')

  const upload = await call(a.harness, 'push')
  assert.equal(upload.status, 200, JSON.stringify(upload.body))
  assert.equal(upload.body.data.ok, true)
  assert.equal(upload.body.data.pushed, true)
  assert.equal(upload.body.data.seeded, true, 'the first upload seeds the empty repository')

  const seededStatus = await call(a.harness, 'status')
  assert.equal(seededStatus.body.data.hasSnapshot, true)

  const preview = await call(b.harness, 'pull', { dryRun: true, withPatch: true })
  assert.equal(preview.body.data.diff.length, 1, 'the differing file is reported before writing')
  assert.deepEqual(preview.body.data.changes.files.map((row) => [row.path, row.status]), [
    ['cordis.patch.yml', 'modified'],
  ])
  assert.match(preview.body.data.changes.files[0].patch, /^\+# profile patch$/m, 'the route returns the line diff')
  assert.equal(await readProfile(b.profile, 'cordis.patch.yml'), PATCH_B, 'the preview writes nothing')

  const download = await call(b.harness, 'pull', {})
  assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
  assert.equal(download.body.data.restartRequired, true)
  assert.equal(await readProfile(b.profile, 'cordis.patch.yml'), PATCH_HOST)
  assert.ok(download.body.data.backupDir, 'a backup directory is recorded')

  // The rollback point the download recorded is reachable through the same route.
  const statusB = await call(b.harness, 'status')
  assert.equal(statusB.body.data.rollback.dir, download.body.data.backupDir)
  const undo = await call(b.harness, 'rollback')
  assert.equal(undo.body.data.ok, true, JSON.stringify(undo.body.data))
  assert.equal(undo.body.data.restartRequired, true)
  assert.equal(await readProfile(b.profile, 'cordis.patch.yml'), PATCH_B)
  const replay = await call(b.harness, 'rollback')
  assert.equal(replay.body.ok, false)
  assert.equal(replay.body.data.blocked, 'nothing-to-roll-back')
  // Re-download for the credential check below, which needs B back in sync.
  await call(b.harness, 'pull', { force: true })

  // A credential-shaped edit cannot be uploaded through the route.
  await writeProfile(
    a.profile,
    'cordis.patch.yml',
    `${PATCH_HOST}    headers:\n      Authorization: "Bearer ${'m'.repeat(24)}"\n`,
  )
  const refused = await call(a.harness, 'push')
  assert.equal(refused.body.data.ok, false)
  assert.equal(refused.body.data.blocked, 'secrets')
  assert.equal(refused.body.data.findings.length, 1)
})

test('a download with nothing configured leaves the profile intact', async (t) => {
  const root = await setup(t)
  const { profile, harness } = await start(t, root, 'device-only')
  const before = await readProfile(profile, 'cordis.patch.yml')

  const preview = await call(harness, 'pull', { dryRun: true })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.ok, false)
  assert.equal(preview.body.data.blocked, 'no-snapshot')

  const applyResult = await call(harness, 'pull', {})
  assert.equal(applyResult.body.ok, false)
  assert.equal(applyResult.body.data.blocked, 'no-snapshot')

  for (const file of ['package.json', 'cordis.patch.yml', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    assert.ok(await readProfile(profile, file), `${file} still exists`)
  }
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), before)
})

test('the route asks before a first download replaces a configured profile', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const a = await start(t, root, 'device-a', { patch: PATCH_HOST })
  // This device already has a patch row of its own and was never synced.
  const c = await start(t, root, 'device-c', { patch: '# mine\n- id: agent-default-model\n  config:\n    provider: local\n' })
  for (const { harness } of [a, c]) {
    await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  }
  await call(a.harness, 'push')

  const before = await readProfile(c.profile, 'cordis.patch.yml')
  const refused = await call(c.harness, 'pull')
  assert.equal(refused.status, 200)
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'confirm')
  assert.equal(refused.body.data.reason, 'first-apply')
  assert.equal(refused.body.data.ownConfig.patchRows, 1)
  assert.ok(
    refused.body.data.willWrite.includes('cordis.patch.yml'),
    'the refusal carries the files the page names before asking for consent',
  )
  assert.equal(await readProfile(c.profile, 'cordis.patch.yml'), before)

  const confirmed = await call(c.harness, 'pull', { confirm: true })
  assert.equal(confirmed.body.data.ok, true, JSON.stringify(confirmed.body.data))
  assert.equal(await readProfile(c.profile, 'cordis.patch.yml'), PATCH_HOST)
})

test('a row configuration seeds the repository without a settings visit', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const profile = await makeProfile(root, 'device-seeded')
  const harness = await startPlugin({ ...profile, name: 'web' }, {
    repoUrl: remote,
    branch: 'trunk',
    autoPush: true,
    uploadIntervalValue: 6,
    uploadIntervalUnit: 'hour',
  })
  t.after(() => harness.dispose())

  const status = await call(harness, 'status')
  assert.equal(status.body.data.config.repoUrl, remote)
  assert.equal(status.body.data.config.branch, 'trunk')
  assert.equal(status.body.data.config.uploadIntervalValue, 6, 'the row seeds the upload interval')
  assert.equal(status.body.data.config.uploadIntervalUnit, 'hour')
  assert.equal(status.body.data.hasSnapshot, false)
  const state = JSON.parse(await readFile(path.join(profile.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.equal(state.config.autoPush, true)
})

test('the plugin stays idle without a profile and resolves DSH_HOME when the Host omits one', async (t) => {
  const root = await setup(t)

  // No profile at all: apply must warn and register nothing.
  const idle = await idleContext()
  apply(idle.ctx, {})
  assert.equal(idle.routes.size, 0)
  assert.match(idle.logs.warn.join('\n'), /no profile is running/)

  // A profile-launched Host may only expose DSH_HOME/DSH_PROFILE_DIR.
  const profile = await makeProfile(root, 'device-env')
  const previous = {
    DSH_HOME: process.env.DSH_HOME,
    DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR,
    DSH_PROFILE: process.env.DSH_PROFILE,
  }
  process.env.DSH_HOME = profile.home
  process.env.DSH_PROFILE_DIR = profile.profileDir
  process.env.DSH_PROFILE = 'web'
  const envHarness = await idleContext()
  try {
    apply(envHarness.ctx, {})
    const status = await call(envHarness, 'status')
    assert.equal(status.status, 200)
    assert.equal(status.body.data.profile, 'web')
    assert.ok(await exists(path.join(profile.home, 'settings-sync')), 'the engine is bound to DSH_HOME')
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    envHarness.dispose()
  }
})

test('the route lists versions and restores an earlier one', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await start(t, root, 'device-a', { patch: PATCH_HOST })
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(harness, 'push')).body.data.ok, true)
  await writeProfile(profile, 'cordis.patch.yml', PATCH_B)
  assert.equal((await call(harness, 'push')).body.data.ok, true)

  const listed = await call(harness, 'history', { limit: 10 })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.data.ok, true)
  assert.equal(listed.body.data.versions.length, 2)
  assert.deepEqual(listed.body.data.versions[0].files, ['cordis.patch.yml'])
  const oldest = listed.body.data.versions[1]

  const secondPage = await call(harness, 'history', { limit: 1, page: 2 })
  assert.equal(secondPage.status, 200)
  assert.equal(secondPage.body.data.ok, true)
  assert.equal(secondPage.body.data.page, 2)
  assert.equal(secondPage.body.data.limit, 1)
  assert.deepEqual(secondPage.body.data.versions.map((version) => version.hash), [oldest.hash], 'the route forwards the page')
  assert.equal(secondPage.body.data.more, false)

  const diff = await call(harness, 'versionDiff', { commit: listed.body.data.versions[0].hash })
  assert.equal(diff.status, 200)
  assert.equal(diff.body.data.ok, true, JSON.stringify(diff.body.data))
  assert.deepEqual(diff.body.data.files.map((file) => file.path), ['cordis.patch.yml'])
  assert.equal(diff.body.data.base.hash, oldest.hash)
  assert.match(diff.body.data.patch, /^\+\[\]$/m)
  const missingDiff = await call(harness, 'versionDiff', { commit: 'not-a-version' })
  assert.equal(missingDiff.body.ok, false)
  assert.equal(missingDiff.body.data.blocked, 'unknown-version')
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_B, 'showing a diff writes nothing')

  const preview = await call(harness, 'restoreVersion', { commit: oldest.hash, dryRun: true, withPatch: true })
  assert.equal(preview.body.data.ok, true, JSON.stringify(preview.body.data))
  assert.deepEqual(preview.body.data.willWrite, ['cordis.patch.yml'])
  assert.deepEqual(preview.body.data.changes.files.map((row) => row.path), ['cordis.patch.yml'])
  assert.match(preview.body.data.changes.files[0].patch, /^\+# profile patch$/m, 'the version content is what the restore adds')
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_B, 'a preview writes nothing')

  const refused = await call(harness, 'restoreVersion', { commit: oldest.hash })
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'confirm')
  assert.equal(refused.body.data.reason, 'restore')
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_B, 'the refusal leaves the profile alone')

  const restored = await call(harness, 'restoreVersion', { commit: oldest.hash, confirm: true })
  assert.equal(restored.body.data.ok, true, JSON.stringify(restored.body.data))
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_HOST)
  assert.ok(restored.body.data.backupDir, 'the restore records a rollback point')

  const status = await call(harness, 'status')
  assert.equal(status.body.data.rollback.dir, restored.body.data.backupDir)
})

test('the route filters the version list by day and by compatibility', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const anchor = await dshAnchor(root)
  const { profile, harness } = await start(
    t,
    root,
    'device-filter',
    {
      patch: PATCH_HOST,
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { installAnchor: anchor },
  )
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(harness, 'push')).body.data.ok, true)

  const all = await call(harness, 'history', { limit: 10 })
  assert.equal(all.body.data.ok, true, JSON.stringify(all.body.data))
  const only = all.body.data.versions[0]
  const day = localDay(new Date(only.at))

  const byDay = await call(harness, 'history', { from: day, to: day })
  assert.equal(byDay.body.data.ok, true, JSON.stringify(byDay.body.data))
  assert.deepEqual(byDay.body.data.versions.map((version) => version.hash), [only.hash], 'the day of this upload holds it')
  assert.equal(byDay.body.data.filter.from, day)
  assert.equal(byDay.body.data.more, false)

  const past = await call(harness, 'history', { from: '2000-01-01', to: '2000-01-02' })
  assert.equal(past.body.data.ok, true)
  assert.deepEqual(past.body.data.versions, [], 'a day with no upload lists nothing')

  const verdict = await call(harness, 'history', { compatibility: [only.compatibility.status] })
  assert.equal(verdict.body.data.ok, true, JSON.stringify(verdict.body.data))
  assert.deepEqual(verdict.body.data.versions.map((version) => version.hash), [only.hash])
  assert.deepEqual(verdict.body.data.filter.compatibility, [only.compatibility.status])

  const refused = await call(harness, 'history', { from: '2000-02-30' })
  assert.equal(refused.status, 200, 'a refused filter is a result, not a transport failure')
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'invalid-filter')
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_HOST, 'a refused filter writes nothing')
})

test('the route reports plugin compatibility and requires the force consent', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const anchor = await dshAnchor(root)
  const author = await start(
    t,
    root,
    'device-a',
    {
      patch: PATCH_HOST,
      deps: { 'dsh-old': '1.0.0' },
      bundles: ['dsh-old'],
      plugins: [pluginManifest('dsh-old', '1.0.0', { enginesDsh: '>=0.3.0' })],
    },
    { installAnchor: anchor },
  )
  await call(author.harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  assert.equal((await call(author.harness, 'push')).body.data.ok, true)

  const status = await call(author.harness, 'status')
  assert.equal(status.body.data.compatibility.status, 'conflict')
  // The forced download below installs nothing real: a stand-in package
  // manager that succeeds keeps the test off the network.
  assert.equal(status.body.data.compatibility.runtimeVersion, '0.2.3-alpha.3')

  const history = await call(author.harness, 'history')
  assert.equal(history.body.data.versions[0].compatibility.status, 'conflict')

  const reader = await start(t, root, 'device-b', { patch: PATCH_B }, {
    installAnchor: anchor,
    packageManager: { command: process.execPath, args: ['-e', 'process.exit(0)'] },
  })
  await call(reader.harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  const preview = await call(reader.harness, 'pull', { dryRun: true })
  assert.equal(preview.body.data.compatibility.status, 'conflict')

  const before = await readProfile(reader.profile, 'package.json')
  const refused = await call(reader.harness, 'pull', { confirm: true })
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'compatibility')
  assert.equal(await readProfile(reader.profile, 'package.json'), before, 'a refused download writes nothing')

  const forced = await call(reader.harness, 'pull', { confirm: true, acceptCompatibility: true })
  assert.equal(forced.body.data.ok, true, JSON.stringify(forced.body.data))
  assert.equal(JSON.parse(await readProfile(reader.profile, 'package.json')).dependencies['dsh-old'], '1.0.0')
})

/** A minimal Host context with no profile facts. */
async function idleContext() {
  const routes = new Map()
  const disposers = []
  const logs = { info: [], warn: [], debug: [], error: [] }
  const logger = {}
  for (const level of Object.keys(logs)) logger[level] = (message) => logs[level].push(String(message))
  const ctx = {
    logger,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(_deps, callback) {
      callback(ctx)
      return () => undefined
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
      getOrigin() {
        return 'http://127.0.0.1:3080'
      },
    },
  }
  return {
    ctx,
    routes,
    logs,
    origin: 'http://127.0.0.1:3080',
    host: '127.0.0.1:3080',
    dispose: () => disposers.forEach((fn) => fn()),
  }
}
