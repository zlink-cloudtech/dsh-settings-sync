import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B, packageJson, pluginManifest } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { dropRemoteFile, makeBareRemote, syncRepoDir } from '../support/remote.js'

async function setup(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  return { root, remote }
}

/** Absolute path of a data path inside a device's Harness home. */
function homePath(device, rel) {
  return path.join(device.home, ...rel.split('/'))
}

async function writeData(device, rel, content) {
  const absolute = homePath(device, rel)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content, 'utf8')
}

async function readData(device, rel) {
  return await readFile(homePath(device, rel), 'utf8')
}

/** The two versions a seeded device needs for a restore: one upload, then one change. */
async function twoVersions(t, label) {
  const { root, remote } = await setup(t, label)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  dropRemoteFile(device, 'profiles/web/pnpm-workspace.yaml', { message: 'drop the workspace file' })
  return { root, remote, device }
}

/** The local calendar day of one instant, the way a filter names days. */
function localDay(instant) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`
}

/** `YYYY-MM-DDTHH:mm:ss±hh:mm` for one instant, so git stores exactly that moment. */
function isoInstant(instant) {
  const pad = (value) => String(value).padStart(2, '0')
  const offset = -instant.getTimezoneOffset()
  const magnitude = Math.abs(offset)
  const clock = `${pad(instant.getHours())}:${pad(instant.getMinutes())}:${pad(instant.getSeconds())}`
  return `${localDay(instant)}T${clock}${offset >= 0 ? '+' : '-'}${pad(Math.floor(magnitude / 60))}:${pad(magnitude % 60)}`
}

/** Commit one empty version at a chosen instant, straight into the sync worktree. */
function commitAt(device, instant, message) {
  const repo = syncRepoDir(device)
  const stamp = isoInstant(instant)
  execFileSync('git', ['-C', repo, 'commit', '--allow-empty', '-q', '-m', message], {
    stdio: 'ignore',
    env: { ...process.env, GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp },
  })
  return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}

/** Run one engine call as if the clock read this instant. */
async function at(instant, task) {
  const stamp = isoInstant(instant)
  const previous = {
    author: process.env.GIT_AUTHOR_DATE,
    committer: process.env.GIT_COMMITTER_DATE,
  }
  process.env.GIT_AUTHOR_DATE = stamp
  process.env.GIT_COMMITTER_DATE = stamp
  try {
    return await task()
  } finally {
    for (const [key, value] of [['GIT_AUTHOR_DATE', previous.author], ['GIT_COMMITTER_DATE', previous.committer]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** A device with one upload followed by one empty version per instant. */
async function versionsAt(t, label, instants) {
  const { root, remote } = await setup(t, label)
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const hashes = instants.map((instant, index) => commitAt(device, instant, `version ${index + 2}`))
  return { device, hashes }
}

/**
 * A device whose first upload conflicts with its DSH and whose second one is
 * accepted: the two versions carry different recorded verdicts.
 */
async function verdicts(t, label, instants) {
  const { root, remote } = await setup(t, label)
  const device = await makeDevice(
    root,
    'device-a',
    {
      deps: { 'dsh-context': '0.87.2' },
      bundles: ['dsh-context'],
      plugins: [pluginManifest('dsh-context', '0.87.2', { enginesDsh: '>=0.9.0' })],
    },
    { dshVersion: '0.2.3-alpha.3' },
  )
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  const first = await at(instants[0], () => device.engine.push())
  assert.equal(first.ok, true, JSON.stringify(first))
  // The same profile installed at a requirement this DSH accepts.
  await writeFile(
    path.join(device.profileDir, 'node_modules', 'dsh-context', 'package.json'),
    `${JSON.stringify(pluginManifest('dsh-context', '0.87.2', { enginesDsh: '>=0.1.0' }), null, 2)}\n`,
    'utf8',
  )
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  const second = await at(instants[1], () => device.engine.push())
  assert.equal(second.ok, true, JSON.stringify(second))
  return device
}

test('history lists every upload newest first with the files it touched', async (t) => {
  const { root, remote } = await setup(t, 'history-list')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  assert.equal((await device.engine.push()).ok, true)

  const listed = await device.engine.history()
  assert.equal(listed.ok, true)
  assert.equal(listed.action, 'history')
  assert.equal(listed.branch, 'main')
  assert.equal(listed.message, '2 version(s)')
  assert.equal(listed.versions.length, 2)

  const [newest, oldest] = listed.versions
  assert.notEqual(newest.hash, oldest.hash, 'the two uploads are two versions')
  assert.equal(newest.hash.startsWith(newest.short), true, 'the short hash addresses the same commit')
  assert.equal(Number.isNaN(Date.parse(newest.at)), false, 'a version carries a parseable timestamp')
  assert.equal(String(newest.author).length > 0, true)
  assert.equal(newest.subject.startsWith('sync: '), true)
  assert.deepEqual(newest.files, ['cordis.patch.yml'], 'the manifest is plumbing, not a version file')
  assert.deepEqual(oldest.files.sort(), ['cordis.patch.yml', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])
})

test('a version diff shows the change that upload introduced', async (t) => {
  const { root, remote } = await setup(t, 'diff-between-versions')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'cordis.patch.yml', PATCH_B)
  assert.equal((await device.engine.push()).ok, true)

  const versions = (await device.engine.history()).versions
  const diff = await device.engine.versionDiff(versions[0].hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.action, 'versionDiff')
  assert.equal(diff.branch, 'main')
  assert.equal(diff.version.hash, versions[0].hash, 'the answer names the version it describes')
  assert.equal(diff.base.hash, versions[1].hash, 'a version is compared with the version it replaced')
  assert.deepEqual(
    diff.files.map((file) => ({ path: file.path, status: file.status })),
    [{ path: 'cordis.patch.yml', status: 'modified' }],
  )
  assert.equal(diff.files[0].deletions > 0, true, 'the replaced rows are counted as removed')
  assert.equal(diff.files[0].additions > 0, true, 'the new patch layer is counted as added')
  assert.match(diff.patch, /^diff --git a\/cordis\.patch\.yml b\/cordis\.patch\.yml$/m, 'the patch path is profile-relative')
  assert.match(diff.patch, /^\+\[\]$/m)
  assert.match(diff.patch, /^-- id: agent-default-model$/m)
  assert.doesNotMatch(diff.patch, /manifest\.json/, 'the repository manifest is not part of a version')
  assert.equal(diff.truncated, false)
})

test('a version diff of the first upload lists what it introduced', async (t) => {
  const { root, remote } = await setup(t, 'diff-first-version')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const [only] = (await device.engine.history()).versions
  const diff = await device.engine.versionDiff(only.hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.base, undefined, 'a root commit has nothing to compare with')
  const patchFile = diff.files.find((file) => file.path === 'cordis.patch.yml')
  assert.ok(patchFile, 'the first upload introduced the patch layer')
  assert.equal(patchFile.status, 'added')
  assert.match(diff.patch, /^\+# profile patch$/m, 'every row of a first upload reads as added')
})

test('a merge version is diffed against its first parent', async (t) => {
  const { root, remote } = await setup(t, 'diff-merge')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)

  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'side'], { stdio: 'ignore' })
  await writeFile(path.join(repo, 'profiles', 'web', 'cordis.patch.yml'), '# from the side branch\n', 'utf8')
  execFileSync('git', ['-C', repo, 'commit', '-q', '-am', 'a side branch upload'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'checkout', '-q', 'main'], { stdio: 'ignore' })
  const tip = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['-C', repo, 'merge', '--no-ff', '-q', '-m', 'merge the side branch', 'side'], { stdio: 'ignore' })
  const merged = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.notEqual(merged, tip, 'the merge is its own version')

  const diff = await device.engine.versionDiff(merged)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.base.hash, tip, 'a merge is compared with the tip it landed on')
  assert.match(diff.patch, /^\+# from the side branch$/m)
  assert.deepEqual(diff.files.map((file) => file.path), ['cordis.patch.yml'])
})

test('a version diff reports a binary file and cuts an unreadable one short', async (t) => {
  const { root, remote } = await setup(t, 'diff-binary')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  assert.equal((await device.engine.push()).ok, true)
  await mkdir(path.dirname(homePath(device, 'storages/workspace.json')), { recursive: true })
  await writeFile(homePath(device, 'storages/workspace.json'), Buffer.from([0, 1, 2, 3, 0, 255]))
  assert.equal((await device.engine.push()).ok, true)

  const binary = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(binary.ok, true, binary.message)
  const dataFile = binary.files.find((file) => file.path === 'data/storages/workspace.json')
  assert.ok(dataFile, 'the data file is part of the version diff')
  assert.equal(dataFile.binary, true, 'a binary file has no line counts to report')
  assert.equal(dataFile.additions, 0)
  assert.equal(dataFile.deletions, 0)
  assert.match(binary.patch, /^Binary files .* differ$/m)

  // A single huge line stays under the line budget but still must not be sent whole.
  await writeProfile(device, 'cordis.patch.yml', '# ' + 'x'.repeat(220_000) + '\n')
  assert.equal((await device.engine.push()).ok, true)
  const longLine = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(longLine.truncated, true, 'an oversized patch is cut')
  assert.equal(longLine.patch.length, 200_000, 'the patch stops at the character cap')
})

test('a version diff lists files only when the change is too large to render', async (t) => {
  const { root, remote } = await setup(t, 'diff-too-large')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  const rows = Array.from({ length: 2100 }, (_, index) => 'row ' + index).join('\n') + '\n'
  await writeProfile(device, 'cordis.patch.yml', rows)
  assert.equal((await device.engine.push()).ok, true)

  const diff = await device.engine.versionDiff((await device.engine.history()).versions[0].hash)
  assert.equal(diff.ok, true, diff.message)
  assert.equal(diff.truncated, true, 'a change above the line budget is summarised, not rendered')
  assert.equal(diff.patch, '')
  assert.deepEqual(diff.files.map((file) => ({ path: file.path, status: file.status })), [
    { path: 'cordis.patch.yml', status: 'modified' },
  ])
  assert.equal(diff.files[0].additions, 2100)
})

test('a version diff refuses a hash the repository does not know', async (t) => {
  const { device } = await twoVersions(t, 'diff-unknown')
  const before = await readProfile(device, 'cordis.patch.yml')

  const unknown = await device.engine.versionDiff('0123456789abcdef0123456789abcdef01234567')
  assert.equal(unknown.ok, false)
  assert.equal(unknown.blocked, 'unknown-version')
  assert.match(unknown.message, /no version/)
  const empty = await device.engine.versionDiff('')
  assert.equal(empty.ok, false)
  assert.equal(empty.blocked, 'unknown-version')

  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused diff leaves the profile alone')
  const status = await device.engine.status()
  assert.equal(status.dirty, false, 'showing a diff never touches the worktree')
})

test('history takes a bounded limit and reports an empty repository', async (t) => {
  const { device } = await twoVersions(t, 'history-limit')
  assert.equal((await device.engine.history({ limit: 1 })).versions.length, 1)
  assert.equal((await device.engine.history({ limit: 1 })).limit, 1)
  assert.equal((await device.engine.history({ limit: 500 })).limit, 100, 'the limit is capped')
  assert.equal((await device.engine.history({ limit: 0 })).limit, 20, 'zero falls back to the default')

  const { root } = await setup(t, 'history-empty')
  const fresh = await makeDevice(root, 'device-empty')
  const empty = await fresh.engine.history()
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.versions, [], 'a repository with no commit has no versions')
  assert.equal(empty.message, 'no versions yet')
})

test('history pages five versions at a time, newest first', async (t) => {
  const instants = Array.from({ length: 12 }, (_, index) => new Date(2020, 2, 1, 10, index, 0))
  const { device, hashes } = await versionsAt(t, 'history-pages', instants)
  // The hashes cover the twelve dated commits; the first upload is their root
  // and therefore sorts after them in git's history even though it is newer.
  const all = (await device.engine.history({ limit: 20 })).versions
  assert.equal(all.length, 13)
  assert.deepEqual(all.slice(0, 12).map((version) => version.hash), hashes.slice().reverse(), 'the dated versions are newest first')

  const first = await device.engine.history({ limit: 5, page: 1 })
  assert.equal(first.ok, true, first.message)
  assert.equal(first.page, 1)
  assert.equal(first.limit, 5)
  assert.deepEqual(first.versions.map((version) => version.hash), hashes.slice(7).reverse(), 'the first page is the newest five versions')
  assert.equal(first.more, true, 'eleven more versions sit behind the page')

  const second = await device.engine.history({ limit: 5, page: 2 })
  assert.equal(second.page, 2)
  assert.deepEqual(second.versions.map((version) => version.hash), hashes.slice(2, 7).reverse(), 'the second page continues where the first ended')
  assert.equal(second.more, true)

  const third = await device.engine.history({ limit: 5, page: 3 })
  assert.equal(third.page, 3)
  assert.deepEqual(third.versions.map((version) => version.hash), all.slice(10).map((version) => version.hash), 'the last page holds the remainder')
  assert.equal(third.versions.length, 3)
  assert.equal(third.more, false, 'the last page has no successor')

  const beyond = await device.engine.history({ limit: 5, page: 4 })
  assert.deepEqual(beyond.versions, [], 'a page past the end is empty')
  assert.equal(beyond.more, false)
  assert.equal(beyond.scanned, 0)
})

test('a filtered list paginates its matches instead of the whole branch', async (t) => {
  const marchFirst = Array.from({ length: 7 }, (_, index) => new Date(2020, 2, 1, 10, index, 0))
  const marchSecond = Array.from({ length: 4 }, (_, index) => new Date(2020, 2, 2, 10, index, 0))
  const { device, hashes } = await versionsAt(t, 'history-filter-pages', [...marchFirst, ...marchSecond])
  const day = { from: '2020-03-01', to: '2020-03-01' }

  const first = await device.engine.history({ ...day, limit: 5, page: 1 })
  assert.deepEqual(
    first.versions.map((version) => version.hash),
    hashes.slice(2, 7).reverse(),
    'the first page holds the newest five of the seven versions on that day',
  )
  assert.equal(first.more, true)
  assert.equal(first.scanned, 5, 'only the three rows on the page are judged for compatibility')

  const second = await device.engine.history({ ...day, limit: 5, page: 2 })
  assert.deepEqual(
    second.versions.map((version) => version.hash),
    hashes.slice(0, 2).reverse(),
    'the second page holds the remaining two matches, not the next five versions of the branch',
  )
  assert.equal(second.more, false)
  assert.equal(second.page, 2)
})

test('history lists only the versions committed on the day it is asked for', async (t) => {
  const { device, hashes } = await versionsAt(t, 'filter-one-day', [
    new Date(2020, 2, 1, 10, 0, 0),
    new Date(2020, 2, 2, 10, 0, 0),
    new Date(2020, 2, 3, 10, 0, 0),
  ])

  const middle = await device.engine.history({ from: '2020-03-02', to: '2020-03-02' })
  assert.equal(middle.ok, true, middle.message)
  assert.deepEqual(
    middle.versions.map((version) => version.hash),
    [hashes[1]],
    'a single day lists only the version committed inside it',
  )
  assert.equal(middle.filter.from, '2020-03-02')
  assert.equal(middle.filter.to, '2020-03-02')
  assert.equal(middle.filter.since, isoInstant(new Date(2020, 2, 2, 0, 0, 0)), 'the day starts at local midnight')
  assert.equal(middle.filter.until, isoInstant(new Date(2020, 2, 2, 23, 59, 59)), 'the day ends at its last second')
  assert.equal(middle.more, false)
  assert.equal(middle.scanned, 1, 'the one listed version is judged for compatibility')
})

test('a day filter includes versions at both ends of the day', async (t) => {
  const { device, hashes } = await versionsAt(t, 'filter-day-bounds', [
    new Date(2020, 2, 1, 0, 0, 0),
    new Date(2020, 2, 1, 23, 59, 59),
    new Date(2020, 2, 2, 0, 0, 0),
  ])

  const day = await device.engine.history({ from: '2020-03-01', to: '2020-03-01' })
  assert.deepEqual(
    day.versions.map((version) => version.hash),
    [hashes[1], hashes[0]],
    'both ends of the day belong to it and the next midnight does not',
  )
})

test('a day range spans every day between its ends', async (t) => {
  const { device, hashes } = await versionsAt(t, 'filter-range', [
    new Date(2020, 2, 1, 9, 0, 0),
    new Date(2020, 2, 2, 9, 0, 0),
    new Date(2020, 2, 3, 9, 0, 0),
  ])

  const since = await device.engine.history({ from: '2020-03-02' })
  assert.deepEqual(since.versions.map((version) => version.hash), [hashes[2], hashes[1]], 'an open end keeps every later day')
  assert.equal(since.filter.to, null)
  const until = await device.engine.history({ to: '2020-03-01' })
  assert.deepEqual(until.versions.map((version) => version.hash), [hashes[0]], 'an open start keeps every earlier day')
  assert.equal(until.filter.from, null)
  const span = await device.engine.history({ from: '2020-03-01', to: '2020-03-03' })
  assert.deepEqual(span.versions.map((version) => version.hash), [hashes[2], hashes[1], hashes[0]])
})

test('a date filter keeps the newest matching versions and reports there are more', async (t) => {
  const { device, hashes } = await versionsAt(t, 'filter-limit-days', [
    new Date(2020, 2, 1, 8, 0, 0),
    new Date(2020, 2, 1, 9, 0, 0),
    new Date(2020, 2, 1, 10, 0, 0),
  ])

  const capped = await device.engine.history({ from: '2020-03-01', to: '2020-03-01', limit: 2 })
  assert.deepEqual(capped.versions.map((version) => version.hash), [hashes[2], hashes[1]], 'the newest matches come first')
  assert.equal(capped.more, true, 'another matching version exists beyond the page')
  assert.equal(capped.scanned, 2, 'only the listed versions are judged for compatibility')
  const whole = await device.engine.history({ from: '2020-03-01', to: '2020-03-01', limit: 5 })
  assert.equal(whole.versions.length, 3)
  assert.equal(whole.more, false)
})

test('history refuses a day that is not a calendar day and a reversed range', async (t) => {
  const { device } = await twoVersions(t, 'filter-invalid')
  const before = await readProfile(device, 'cordis.patch.yml')

  for (const day of ['2026-02-30', '2026-13-01', '12/04/2026', '2026-12-4']) {
    const refused = await device.engine.history({ from: day })
    assert.equal(refused.ok, false, `${day} is not a day`)
    assert.equal(refused.blocked, 'invalid-filter')
    assert.match(refused.message, /calendar day/)
  }
  const reversed = await device.engine.history({ from: '2026-12-04', to: '2026-12-01' })
  assert.equal(reversed.ok, false)
  assert.equal(reversed.blocked, 'invalid-filter')
  assert.match(reversed.message, /after the end day/)

  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused filter writes nothing')
  assert.equal((await device.engine.status()).dirty, false, 'a refused filter never touches the worktree')
})

test('a day without versions lists nothing', async (t) => {
  const { device } = await twoVersions(t, 'filter-empty-day')
  const empty = await device.engine.history({ from: '2020-03-01', to: '2020-03-01' })
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.versions, [])
  assert.equal(empty.message, 'no versions match the filter')
})

test('history filters versions by plugin compatibility', async (t) => {
  const device = await verdicts(t, 'filter-verdict', [
    new Date(2020, 2, 1, 10, 0, 0),
    new Date(2020, 2, 2, 10, 0, 0),
  ])
  const listed = await device.engine.history()
  assert.equal(listed.versions[0].compatibility.status, 'ok', 'the second upload is accepted by this DSH')
  assert.equal(listed.versions[1].compatibility.status, 'conflict', 'the first upload is not')

  const conflicts = await device.engine.history({ compatibility: ['conflict'] })
  assert.deepEqual(conflicts.versions.map((version) => version.hash), [listed.versions[1].hash])
  assert.deepEqual(conflicts.filter.compatibility, ['conflict'])
  assert.equal(conflicts.scanned, 2, 'both candidates are judged')
  assert.equal(conflicts.more, false)

  const compatible = await device.engine.history({ compatibility: ['ok'] })
  assert.deepEqual(compatible.versions.map((version) => version.hash), [listed.versions[0].hash])
  const either = await device.engine.history({ compatibility: ['ok', 'conflict'] })
  assert.equal(either.versions.length, 2, 'two verdicts keep both versions')
  const any = await device.engine.history({ compatibility: [] })
  assert.equal(any.filter, null, 'an empty verdict list hides nothing')
})

test('a compatibility filter combines with the day range', async (t) => {
  const device = await verdicts(t, 'filter-verdict-day', [
    new Date(2020, 2, 1, 10, 0, 0),
    new Date(2020, 2, 2, 10, 0, 0),
  ])

  const conflicts = await device.engine.history({ from: '2020-03-01', to: '2020-03-01', compatibility: ['conflict'] })
  assert.equal(conflicts.versions.length, 1, 'the first day holds the conflicting version')
  const none = await device.engine.history({ from: '2020-03-01', to: '2020-03-01', compatibility: ['ok'] })
  assert.deepEqual(none.versions, [], 'that day holds no compatible version')
  assert.equal(none.more, false)
})

test('a compatibility filter judges one more match than the page shows', async (t) => {
  const device = await verdicts(t, 'filter-verdict-limit', [
    new Date(2020, 2, 1, 10, 0, 0),
    new Date(2020, 2, 2, 10, 0, 0),
  ])

  const first = await device.engine.history({ compatibility: ['ok'], limit: 1 })
  assert.equal(first.versions.length, 1)
  assert.equal(first.scanned, 2, 'the older candidate is judged to answer whether another page exists')
  assert.equal(first.more, false, 'no older compatible version remains')
  assert.equal(first.scanLimited, false)
})

test('a compatibility filter pages over its matching versions only', async (t) => {
  const device = await verdicts(t, 'filter-verdict-pages', [
    new Date(2020, 2, 1, 10, 0, 0),
    new Date(2020, 2, 2, 10, 0, 0),
  ])
  await writeProfile(device, 'cordis.patch.yml', PATCH_A)
  const third = await at(new Date(2020, 2, 3, 10, 0, 0), () => device.engine.push())
  assert.equal(third.ok, true, JSON.stringify(third))

  const listed = (await device.engine.history({ limit: 10 })).versions
  assert.deepEqual(listed.map((version) => version.compatibility.status), ['ok', 'ok', 'conflict'])

  const first = await device.engine.history({ compatibility: ['ok'], limit: 1, page: 1 })
  assert.deepEqual(first.versions.map((version) => version.hash), [listed[0].hash], 'the newest match opens the list')
  assert.equal(first.more, true, 'another matching version exists')
  assert.equal(first.scanned, 2, 'the next match is judged to prove the page has a successor')

  const second = await device.engine.history({ compatibility: ['ok'], limit: 1, page: 2 })
  assert.deepEqual(second.versions.map((version) => version.hash), [listed[1].hash], 'the second page holds the next match')
  assert.equal(second.more, false)
  assert.equal(second.scanned, 3, 'the conflicting version before the matches is judged and skipped')
})

test('a compatibility scan is bounded and reports what it examined', async (t) => {
  const { device } = await twoVersions(t, 'filter-verdict-scan')
  for (let index = 0; index < 99; index += 1) {
    commitAt(device, new Date(2020, 2, 1, 10, 0, index % 60), `filler ${index + 1}`)
  }
  const listed = await device.engine.history({ limit: 100 })
  assert.equal(listed.versions.length, 100, 'the branch now holds a full scan window')
  assert.equal(listed.more, true, 'one older version remains unlisted')

  const none = await device.engine.history({ compatibility: ['conflict'] })
  assert.deepEqual(none.versions, [])
  assert.equal(none.scanned, 100, 'the scan stops at its window instead of walking the whole branch')
  assert.equal(none.more, true, 'unexamined older versions may still match')
  assert.equal(none.scanLimited, true, 'the answer was cut short by the scan window')
})

test('history refuses a compatibility verdict it does not know', async (t) => {
  const { device } = await twoVersions(t, 'filter-verdict-invalid')
  const refused = await device.engine.history({ compatibility: ['maybe'] })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'invalid-filter')
  assert.match(refused.message, /compatibility/)
  assert.equal((await device.engine.status()).dirty, false, 'a refused filter never touches the worktree')
})

test('restoring an earlier version mirrors it and leaves the branch tip alone', async (t) => {
  const { device } = await twoVersions(t, 'restore-mirror')
  const download = await device.engine.pull({ confirm: true })
  assert.equal(download.ok, true, download.message)
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'the tip does not carry the file')

  const before = await device.engine.status()
  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true, preview.message)
  assert.deepEqual(preview.willWrite, ['pnpm-workspace.yaml'])
  assert.deepEqual(preview.willDelete, [])
  assert.equal(preview.dryRun, true)
  assert.equal(preview.version.hash, oldest.hash)

  const refused = await device.engine.restoreVersion(oldest.hash)
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.equal(refused.reason, 'restore')
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'nothing is written before consent')

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(await readProfile(device, 'pnpm-workspace.yaml'), 'packages:\n  - .\n')
  assert.ok(restored.backupDir, 'a rollback point is taken before the restore')
  assert.equal(restored.restartRequired, true)

  const after = await device.engine.status()
  assert.equal(after.head, before.head, 'restoring a version never moves the branch tip')
  assert.equal(after.dirty, false, 'the sync worktree stays clean')

  const undo = await device.engine.rollback({})
  assert.equal(undo.ok, true, undo.message)
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false, 'rollback undoes the restore')
})

test('a restore preview shows the line diff between this device and that version', async (t) => {
  const { device } = await twoVersions(t, 'restore-diff')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const oldest = (await device.engine.history()).versions[1]

  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true, withPatch: true })
  assert.equal(preview.ok, true, preview.message)
  const row = preview.changes.files.find((file) => file.path === 'pnpm-workspace.yaml')
  assert.ok(row, JSON.stringify(preview.changes))
  assert.equal(row.status, 'added', 'the version carries a file this device no longer has')
  assert.equal(row.deletions, 0)
  assert.match(row.patch, /^new file mode 100644$/m)
  assert.match(row.patch, /^\+packages:$/m)
  assert.equal(
    await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')),
    false,
    'a preview writes nothing',
  )

  const refused = await device.engine.restoreVersion(oldest.hash, { withPatch: true })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'confirm')
  assert.ok(refused.changes, 'the confirmation carries the same diff')
})

test('a restore preview without the diff option reads no patch', async (t) => {
  const { device } = await twoVersions(t, 'restore-no-patch')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.equal(preview.changes, undefined)
  assert.deepEqual(preview.willWrite, ['pnpm-workspace.yaml'], 'the file list is still reported')
})

test('restoring the version this device already matches writes nothing', async (t) => {
  const { device } = await twoVersions(t, 'restore-noop')
  assert.equal((await device.engine.pull({ confirm: true })).ok, true)
  const before = await device.engine.readState()
  const newest = (await device.engine.history()).versions[0]
  const restored = await device.engine.restoreVersion(newest.hash, { confirm: true })
  assert.equal(restored.ok, true)
  assert.deepEqual(restored.applied, [])
  assert.deepEqual(restored.removed, [])
  assert.equal(restored.message, 'this device already matches that version')
  const after = await device.engine.readState()
  assert.equal(after.rollbackPoints.length, before.rollbackPoints.length, 'a no-op restore adds no rollback point')
})

test('restoring a version removes a file the version does not carry', async (t) => {
  const { device } = await twoVersions(t, 'restore-delete')
  // The upload never deletes a synced file, so the workspace file is still here.
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), true)

  const newest = (await device.engine.history()).versions[0]
  const preview = await device.engine.restoreVersion(newest.hash, { dryRun: true })
  assert.deepEqual(preview.willDelete, ['pnpm-workspace.yaml'], 'the version does not carry the file')
  const restored = await device.engine.restoreVersion(newest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.deepEqual(restored.removed, ['pnpm-workspace.yaml'])
  assert.equal(await exists(path.join(device.profileDir, 'pnpm-workspace.yaml')), false)
})

test('restoring a version that moves package files runs the install', async (t) => {
  const { root, remote } = await setup(t, 'restore-install')
  const device = await makeDevice(root, 'device-a', { deps: { 'dsh-context': '0.1.0' }, bundles: [] })
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await device.engine.push()).ok, true)
  await writeProfile(device, 'package.json', packageJson({ 'dsh-context': '0.2.0' }, []))
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  let installs = 0
  const restored = await device.engine.restoreVersion(oldest.hash, {
    confirm: true,
    installRunner: async () => {
      installs += 1
      return { ok: true }
    },
  })
  assert.equal(restored.ok, true, restored.message)
  assert.equal(installs, 1, 'a restored package.json needs the profile install')
  assert.equal(JSON.parse(await readProfile(device, 'package.json')).dependencies['dsh-context'], '0.1.0')
})

test('a version that carries no configuration snapshot is refused', async (t) => {
  const { device } = await twoVersions(t, 'restore-empty-version')
  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'rm', '-rq', '.'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'an empty tree'], { stdio: 'ignore' })
  const empty = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const before = await readProfile(device, 'cordis.patch.yml')

  const refused = await device.engine.restoreVersion(empty, { confirm: true })
  assert.equal(refused.ok, false)
  assert.equal(refused.blocked, 'no-snapshot')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused restore writes nothing')
})

test('a restore refuses a version outside the branch history and an unknown hash', async (t) => {
  const { device } = await twoVersions(t, 'restore-guard')
  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'checkout', '-q', '-b', 'side'], { stdio: 'ignore' })
  execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'a side branch version'], { stdio: 'ignore' })
  const sideHash = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['-C', repo, 'checkout', '-q', 'main'], { stdio: 'ignore' })

  const before = await readProfile(device, 'cordis.patch.yml')
  const outside = await device.engine.restoreVersion(sideHash, { confirm: true })
  assert.equal(outside.ok, false)
  assert.equal(outside.blocked, 'not-in-history')
  assert.match(outside.message, /download the branch/)

  const unknown = await device.engine.restoreVersion('0123456789abcdef0123456789abcdef01234567', { confirm: true })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.blocked, 'unknown-version')

  const missing = await device.engine.restoreVersion('', { confirm: true })
  assert.equal(missing.blocked, 'unknown-version')
  assert.equal(await readProfile(device, 'cordis.patch.yml'), before, 'a refused restore leaves the profile alone')
})

test('a restore brings back a plugin data file the version carried', async (t) => {
  const { root, remote } = await setup(t, 'restore-data-file')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  await writeData(device, 'storages/workspace.json', '{"version":1}\n')
  assert.equal((await device.engine.push()).ok, true)
  await writeData(device, 'storages/workspace.json', '{"version":2}\n')
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.deepEqual(preview.willWrite, ['storages/workspace.json'])

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.match(await readData(device, 'storages/workspace.json'), /"version":1/)
  assert.equal(restored.applied[0].kind, 'data')
})

test('a restore mirrors a directory version and reports the edits it would replace', async (t) => {
  const { root, remote } = await setup(t, 'restore-data-directory')
  const device = await makeDevice(root, 'device-a')
  await device.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/dsh-context'] })
  await writeData(device, 'storages/dsh-context/price-book.v1.json', '{"price":1}\n')
  assert.equal((await device.engine.push()).ok, true)
  await writeData(device, 'storages/dsh-context/recoms.v1.json', '{"recoms":[]}\n')
  await rm(homePath(device, 'storages/dsh-context/price-book.v1.json'))
  assert.equal((await device.engine.push()).ok, true)

  const oldest = (await device.engine.history()).versions[1]
  await writeData(device, 'storages/dsh-context/recoms.v1.json', '{"recoms":["local-edit"]}\n')
  const preview = await device.engine.restoreVersion(oldest.hash, { dryRun: true })
  assert.equal(preview.ok, true)
  assert.deepEqual(preview.drift.map((row) => row.file), ['storages/dsh-context'], 'the local edit is reported')

  const restored = await device.engine.restoreVersion(oldest.hash, { confirm: true })
  assert.equal(restored.ok, true, restored.message)
  assert.match(await readData(device, 'storages/dsh-context/price-book.v1.json'), /price/)
  await assert.rejects(
    () => readData(device, 'storages/dsh-context/recoms.v1.json'),
    'a file the version does not carry is removed inside the mirrored directory',
  )
  assert.match(await readData(device, 'storages/dsh-context/price-book.v1.json'), /price/, 'the older directory content is back')
})
