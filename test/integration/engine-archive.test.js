import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { buildArchiveDocument } from '../../lib/archive.js'
import { readZipFile, writeZipFile } from '../../lib/zip.js'
import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B, pluginManifest } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { makeBareRemote } from '../support/remote.js'

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function setup(t, label = 'engine-archive') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** A device with one plugin data path selected and a file behind it. */
async function deviceWithData(root, name, seed) {
  const device = await makeDevice(root, name, seed)
  const data = JSON.stringify({ hosts: ['example.invalid'] }) + '\n'
  await writeFile(path.join(device.home, 'dsh-ssh.json'), data, 'utf8')
  await device.engine.saveConfig({ dataPaths: ['dsh-ssh.json'] })
  return { device, data }
}

/** Point two devices at one shared archive folder, as a USB stick or a synced drive would. */
async function shareFolder(root, ...devices) {
  const folder = path.join(root, 'shared-archives')
  for (const device of devices) await device.engine.saveConfig({ archiveDir: folder })
  return folder
}

/** Write one zip whose marker and manifest describe a snapshot of the given files. */
async function writeArchive(target, { profile = 'web', branch = 'main', files = {} }) {
  const entries = []
  const manifestFiles = {}
  for (const [rel, content] of Object.entries(files)) {
    const bytes = Buffer.from(content, 'utf8')
    manifestFiles['profiles/' + profile + '/' + rel] = { sha256: digest(bytes), bytes: bytes.length }
    entries.push({ name: 'profiles/' + profile + '/' + rel, directory: false, data: bytes })
  }
  const manifest = Buffer.from(JSON.stringify({ schemaVersion: 3, profile, files: manifestFiles, data: {} }, null, 2) + '\n')
  const body = [{ name: 'manifest.json', directory: false, data: manifest }, ...entries]
  const document = buildArchiveDocument({ profile, environment: { id: branch, name: 'Default', branch }, branch, entries: body })
  await writeZipFile(target, [{ name: 'archive.json', directory: false, data: Buffer.from(JSON.stringify(document, null, 2) + '\n') }, ...body])
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
}

test('an export lands in the archive history and never in the remote version history', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { device } = await deviceWithData(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const repo = path.join(device.home, 'settings-sync', 'repo')
  const headBefore = git(repo, ['rev-parse', 'HEAD'])
  const historyBefore = await device.engine.history({})
  const stateBefore = JSON.parse(await readFile(path.join(device.home, 'settings-sync', 'state.json'), 'utf8'))

  const exported = await device.engine.exportArchive()
  assert.equal(exported.ok, true, exported.message)
  assert.equal(exported.files, 6, 'the manifest, the four profile files and the selected data path are in the archive')
  assert.equal(path.dirname(exported.path), path.join(device.home, 'settings-sync', 'archives'), 'the default archive folder is used')

  assert.equal(git(repo, ['rev-parse', 'HEAD']), headBefore, 'the sync worktree has no new commit')
  assert.equal(git(repo, ['status', '--porcelain']), '', 'the sync worktree is left clean')
  const historyAfter = await device.engine.history({})
  assert.deepEqual(historyAfter.versions.map((row) => row.hash), historyBefore.versions.map((row) => row.hash),
    'the remote version history is unchanged')
  const stateAfter = JSON.parse(await readFile(path.join(device.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.deepEqual(stateAfter.lastApplied, stateBefore.lastApplied, 'the remote drift anchors are unchanged')

  const archives = await device.engine.archiveHistory({})
  assert.equal(archives.ok, true, archives.message)
  assert.deepEqual(archives.versions.map((row) => row.id), [exported.id], 'the export is the one archive version')
  assert.equal(archives.versions[0].environment.branch, 'main')
  assert.equal(archives.versions[0].compatibility.status !== undefined, true)
})

test('an export names the profile, the environment, the local time and the device', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-a')
  const created = await device.engine.createEnvironment({ name: '测试 环境/1' })
  assert.equal(created.ok, true, created.message)
  await device.engine.switchEnvironment({ id: created.environment.id })
  const first = await device.engine.exportArchive()
  assert.equal(first.ok, true, first.message)
  assert.match(first.id, /^web_测试-环境-1_\d{8}-\d{6}_device-a\.zip$/)
  const second = await device.engine.exportArchive()
  assert.notEqual(second.id, first.id, 'a second export in the same second never overwrites the first')
})

test('the export is this device\'s configuration even when the sync worktree holds another one', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const owner = await makeDevice(root, 'owner')
  await owner.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await owner.engine.push()).ok, true)

  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await device.engine.pull({ dryRun: true })
  const exported = await device.engine.exportArchive()
  assert.equal(exported.ok, true, exported.message)
  const zip = await readZipFile(exported.path)
  const patch = zip.entries.find((entry) => entry.name === 'profiles/web/cordis.patch.yml')
  assert.equal(patch.data.toString('utf8'), PATCH_B, 'the archive holds what this device runs, not the repository copy')
})

test('loading a zip copies it into the archive folder under the naming rule without applying it', async (t) => {
  const root = await setup(t)
  const { device: source } = await deviceWithData(root, 'device-a')
  const exported = await source.engine.exportArchive()
  const outside = path.join(root, 'downloaded copy.zip')
  await writeFile(outside, await readFile(exported.path))

  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  const loaded = await device.engine.loadArchive({ path: outside })
  assert.equal(loaded.ok, true, loaded.message)
  assert.equal(loaded.loaded, true)
  assert.equal(loaded.id, exported.id, 'the copy is renamed from what the archive records')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'loading never applies the archive')
  assert.equal((await device.engine.status()).hasSnapshot, false, 'loading adopts nothing into remote sync')

  const again = await device.engine.loadArchive({ path: outside })
  assert.equal(again.ok, true, again.message)
  assert.equal(again.duplicate, true, 'the same bytes are not copied twice')
  assert.equal((await device.engine.archiveHistory({})).versions.length, 1)

  const missing = await device.engine.loadArchive({ path: path.join(root, 'missing.zip') })
  assert.equal(missing.blocked, 'archive-path')
  const directory = await device.engine.loadArchive({ path: root })
  assert.equal(directory.blocked, 'archive-path')
})

test('a damaged, foreign or credential-carrying zip is refused and never enters the folder', async (t) => {
  const root = await setup(t)
  const { device: source } = await deviceWithData(root, 'device-a')
  const exported = await source.engine.exportArchive()
  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })

  const bytes = await readFile(exported.path)
  const truncated = path.join(root, 'truncated.zip')
  await writeFile(truncated, bytes.subarray(0, Math.max(1, bytes.length - 30)))
  assert.equal((await device.engine.loadArchive({ path: truncated })).blocked, 'archive-corrupt')

  const parsed = await readZipFile(exported.path)
  const marker = JSON.parse(parsed.entries.find((entry) => entry.name === 'archive.json').data.toString('utf8'))
  const foreign = path.join(root, 'foreign.zip')
  await writeZipFile(foreign, parsed.entries.map((entry) => (
    entry.name === 'archive.json' ? { ...entry, data: Buffer.from(JSON.stringify({ ...marker, profile: 'other' })) } : entry
  )))
  assert.equal((await device.engine.loadArchive({ path: foreign })).blocked, 'foreign-profile')

  const secret = path.join(root, 'secret.zip')
  await writeArchive(secret, { files: { 'cordis.patch.yml': '- id: provider\n  config:\n    apiKey: "sk-abcdefghijklmnopqrstuvwxyz"\n' } })
  const refused = await device.engine.loadArchive({ path: secret })
  assert.equal(refused.blocked, 'secrets')
  assert.equal(refused.findings.length > 0, true)

  assert.deepEqual((await device.engine.archiveHistory({})).versions, [], 'no refused zip is listed')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'no refusal changes the profile')
})

test('the archive history skips zips of another profile and damaged files, and filters by day', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-a')
  const folder = await shareFolder(root, device)
  const exported = await device.engine.exportArchive()
  assert.equal(path.dirname(exported.path), folder)
  await writeArchive(path.join(folder, 'other_x.zip'), { profile: 'other', files: { 'package.json': '{}\n' } })
  await writeFile(path.join(folder, 'broken.zip'), 'not a zip')
  await writeFile(path.join(folder, 'notes.txt'), 'ignored')

  const listed = await device.engine.archiveHistory({})
  assert.deepEqual(listed.versions.map((row) => row.id), [exported.id])
  assert.deepEqual(listed.skipped, { foreign: 1, corrupt: 1 })
  const cached = await device.engine.archiveHistory({})
  assert.deepEqual(cached.versions.map((row) => row.id), [exported.id], 'a cached listing reads the same')

  const none = await device.engine.archiveHistory({ to: '2000-01-01' })
  assert.deepEqual(none.versions, [], 'a day range before the export matches nothing')
  assert.equal((await device.engine.archiveHistory({ from: 'yesterday' })).blocked, 'invalid-filter')
  assert.equal((await device.engine.archiveHistory({ compatibility: 'maybe' })).blocked, 'invalid-filter')
})

test('an archive diff compares one archive with the one listed before it', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-a')
  const first = await device.engine.exportArchive()
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  const second = await device.engine.exportArchive()
  assert.equal(second.ok, true, second.message)

  const oldest = await device.engine.archiveDiff(first.id)
  assert.equal(oldest.ok, true, oldest.message)
  assert.equal(oldest.base, undefined, 'the oldest archive has nothing before it')
  assert.equal(oldest.files.every((file) => file.status === 'added'), true, 'every file of the oldest archive reads as added')

  const newest = await device.engine.archiveDiff(second.id)
  assert.equal(newest.ok, true, newest.message)
  assert.equal(newest.base.id, first.id)
  assert.deepEqual(newest.files.map((file) => file.path), ['cordis.patch.yml'], 'only the edited file differs')
  assert.match(newest.patch, /^diff --git a\/cordis\.patch\.yml b\/cordis\.patch\.yml/m, 'paths are profile-relative')

  assert.equal((await device.engine.archiveDiff('../state.json')).blocked, 'unknown-archive')
  assert.equal((await device.engine.archiveDiff('missing.zip')).blocked, 'unknown-archive')
})

test('restoring an archive asks first, then writes it and leaves remote sync alone', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { device: source, data } = await deviceWithData(root, 'device-a')
  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await shareFolder(root, source, device)
  const exported = await source.engine.exportArchive()
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const repo = path.join(device.home, 'settings-sync', 'repo')
  const headBefore = git(repo, ['rev-parse', 'HEAD'])

  const preview = await device.engine.restoreArchive(exported.id, { dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  assert.match(preview.willWrite.join(','), /cordis\.patch\.yml/)
  assert.equal(preview.changes.files.length > 0, true, 'the preview carries the line diff')
  assert.deepEqual(preview.drift, [], 'an archive restore never judges remote drift anchors')

  const unconfirmed = await device.engine.restoreArchive(exported.id, {})
  assert.equal(unconfirmed.blocked, 'confirm')
  assert.equal(unconfirmed.reason, 'archive')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'a refusal writes nothing')

  const restored = await device.engine.restoreArchive(exported.id, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_A, 'the profile mirrors the archive')
  assert.equal(await readFile(path.join(device.home, 'dsh-ssh.json'), 'utf8'), data, 'the plugin data path arrives too')

  assert.equal(git(repo, ['rev-parse', 'HEAD']), headBefore, 'the sync worktree has no new commit')
  const status = await device.engine.status()
  assert.equal(status.rollback, undefined, 'the remote rollback stack is empty')
  assert.equal(status.archive.rollback.action, 'restoreArchive', 'the archive card has its own rollback point')
  const remoteHead = execFileSync('git', ['--git-dir', remote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()
  assert.equal(remoteHead, headBefore, 'nothing reached the remote')
})

test('the archive and remote rollback stacks are independent', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const owner = await makeDevice(root, 'owner')
  await owner.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await owner.engine.push()).ok, true)
  const exported = await owner.engine.exportArchive()

  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await shareFolder(root, device)
  await device.engine.loadArchive({ path: exported.path })
  const restored = await device.engine.restoreArchive(exported.id, { confirm: true })
  assert.equal(restored.ok, true, restored.message)

  const remoteUndo = await device.engine.rollback({})
  assert.equal(remoteUndo.blocked, 'nothing-to-roll-back', 'an archive restore is not on the remote stack')
  const archiveUndo = await device.engine.archiveRollback({})
  assert.equal(archiveUndo.ok, true, archiveUndo.message)
  assert.equal(archiveUndo.stack, 'archive')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'the archive rollback puts the profile back')
  assert.equal((await device.engine.archiveRollback({})).blocked, 'nothing-to-roll-back')
})

test('a rollback stops and names the files another apply changed since, until confirmed', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const owner = await makeDevice(root, 'owner')
  await owner.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await owner.engine.push()).ok, true)

  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const download = await device.engine.pull({ confirm: true })
  assert.equal(download.ok, true, download.message)

  const archived = path.join(root, 'patch-only.zip')
  await writeArchive(archived, { files: { 'cordis.patch.yml': '# from an archive\n' } })
  const loaded = await device.engine.loadArchive({ path: archived })
  assert.equal(loaded.ok, true, loaded.message)
  assert.equal((await device.engine.restoreArchive(loaded.id, { confirm: true })).ok, true)

  const stopped = await device.engine.rollback({})
  assert.equal(stopped.ok, false)
  assert.equal(stopped.blocked, 'superseded')
  assert.equal(stopped.changed.includes('cordis.patch.yml'), true, 'the file the archive rewrote is named')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), '# from an archive\n', 'nothing is undone before the confirmation')

  const forced = await device.engine.rollback({ confirm: true })
  assert.equal(forced.ok, true, forced.message)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'the confirmed rollback restores the pre-download profile')
})

test('an archive restore whose plugins this DSH rejects asks for a separate consent', async (t) => {
  const root = await setup(t)
  const owner = await makeDevice(root, 'device-a', {
    patch: PATCH_A,
    deps: { 'dsh-context': '0.87.2' },
    bundles: ['dsh-context'],
    plugins: [pluginManifest('dsh-context', '0.87.2', { enginesDsh: '>=99.0.0' })],
  })
  const device = await makeDevice(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  await shareFolder(root, owner, device)
  const exported = await owner.engine.exportArchive()
  assert.equal(exported.ok, true, exported.message)

  const listed = await device.engine.archiveHistory({ compatibility: 'conflict' })
  assert.deepEqual(listed.versions.map((row) => row.id), [exported.id], 'the history filter sees the recorded conflict')
  const refused = await device.engine.restoreArchive(exported.id, { confirm: true })
  assert.equal(refused.blocked, 'compatibility')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_B, 'no write without the compatibility consent')
  const forced = await device.engine.restoreArchive(exported.id, { confirm: true, acceptCompatibility: true })
  assert.equal(forced.ok, true, forced.message)
  assert.equal(await readProfile(device, 'cordis.patch.yml'), PATCH_A)
})

test('an export refuses a device with no configuration, and is local even with an unreachable remote', async (t) => {
  const root = await setup(t)
  const empty = await makeDevice(root, 'empty', { omit: ['package.json', 'cordis.patch.yml', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'] })
  const refused = await empty.engine.exportArchive()
  assert.equal(refused.blocked, 'no-snapshot')

  const offline = await makeDevice(root, 'offline')
  await offline.engine.saveConfig({ backend: 'webdav', webdavUrl: 'http://127.0.0.1:1/dav' })
  const exported = await offline.engine.exportArchive()
  assert.equal(exported.ok, true, 'export is local even when the configured remote is unreachable')

  const secret = await makeDevice(root, 'secret', { patch: '- id: provider\n  config:\n    apiKey: "sk-abcdefghijklmnopqrstuvwxyz"\n' })
  const blocked = await secret.engine.exportArchive()
  assert.equal(blocked.blocked, 'secrets', 'credential-shaped content is never exported')
  assert.deepEqual(await readdir(path.join(secret.home, 'settings-sync', 'archives')).catch(() => []), [])
})

test('the archive folder is configurable, validated and reported by the status', async (t) => {
  const root = await setup(t)
  const device = await makeDevice(root, 'device-a')
  await assert.rejects(device.engine.saveConfig({ archiveDir: 'relative/dir' }), /absolute path/)
  const folder = await shareFolder(root, device)
  const status = await device.engine.status()
  assert.equal(status.archive.dir, folder)
  assert.equal(status.archive.configured, true)
  assert.equal((await device.engine.archiveHistory({})).exists, false, 'a folder that does not exist yet lists nothing')

  const blocker = path.join(root, 'blocked')
  await mkdir(blocker)
  await chmod(blocker, 0o500)
  await device.engine.saveConfig({ archiveDir: path.join(blocker, 'inside') })
  const refused = await device.engine.exportArchive()
  await chmod(blocker, 0o700)
  assert.equal(refused.ok, false, 'an unwritable folder refuses the export')
  assert.equal(refused.blocked, 'archive-error')

  await device.engine.saveConfig({ archiveDir: '' })
  assert.equal((await device.engine.status()).archive.dir, path.join(device.home, 'settings-sync', 'archives'), 'empty means the default folder')
  assert.equal(await exists(path.join(device.home, 'settings-sync', 'archives')), false, 'the default folder is only created on first write')
})
