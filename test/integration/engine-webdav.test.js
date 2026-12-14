/**
 * Two devices, one WebDAV collection.
 *
 * The same engine that runs against a git remote runs against a WebDAV remote:
 * this file checks the parts that only exist for the second backend — seeding a
 * fresh collection, degrading the history/ahead-behind claims, refusing another
 * profile's snapshot, classifying failures, and keeping the password on this
 * device.
 */
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

import { makeRoot, cleanupRoot } from '../support/env.js'
import { PATCH_B } from '../support/fixtures.js'
import { makeDevice, readProfile, writeProfile } from '../support/profile.js'
import { makeBareRemote } from '../support/remote.js'
import { startWebdav } from '../support/webdav.js'
import { createEngine } from '../../lib/engine.js'
import { seedProfile } from '../support/profile.js'

const USERNAME = 'dave'
const PASSWORD = 'webdav-test-secret'

/** One started fake collection plus the root it stores into. */
async function startCollection(root) {
  const store = path.join(root, 'webdav')
  await mkdir(store, { recursive: true })
  const server = await startWebdav({ root: store, username: USERNAME, password: PASSWORD })
  return { server, store }
}

/** Every file below one directory, POSIX-relative. */
async function walk(root, prefix = '') {
  const rows = []
  for (const entry of await readdir(path.join(root, ...prefix.split('/').filter(Boolean)), { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) rows.push(...(await walk(root, rel)))
    else rows.push(rel)
  }
  return rows
}

/** Configure one device for the collected URL. */
async function useWebdav(device, url, overrides = {}) {
  return await device.engine.saveConfig({
    backend: 'webdav',
    webdavUrl: url,
    webdavUsername: USERNAME,
    webdavPassword: PASSWORD,
    ...overrides,
  })
}

test('a WebDAV device seeds a fresh collection and another device downloads it', { timeout: 60_000 }, async (t) => {
  const root = await makeRoot('webdav-two-devices')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const url = `${server.url}/dsh`

  const a = await makeDevice(root, 'device-a')
  const b = await makeDevice(root, 'device-b')
  await useWebdav(a, url)
  const unsynced = await a.engine.pull({ dryRun: true })
  assert.equal(unsynced.ok, false, 'a fresh collection has no snapshot to download yet')
  assert.equal(unsynced.blocked, 'no-snapshot')

  // Give the snapshot something this device alone carries, so the second device
  // has a real difference to preview.
  await writeProfile(a, 'cordis.patch.yml', '# written on device A\n')
  const seeded = await a.engine.push()
  assert.equal(seeded.ok, true, JSON.stringify(seeded))
  assert.equal(seeded.seeded, true, 'the first upload creates the collection and the channel directory')
  assert.equal(seeded.pushed, true)
  assert.equal(seeded.branch, 'main')

  await useWebdav(b, url)
  const preview = await b.engine.pull({ dryRun: true })
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.ok(preview.diff.some((row) => row.status !== 'same'), 'the second device sees the snapshot as a change')

  const applied = await b.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, JSON.stringify(applied))
  assert.equal(await readProfile(b, 'cordis.patch.yml'), '# written on device A\n')
  assert.equal(await readProfile(b, 'package.json'), await readProfile(a, 'package.json'))

  await writeProfile(b, 'cordis.patch.yml', '# written on device B\n')
  const uploaded = await b.engine.push()
  assert.equal(uploaded.ok, true, JSON.stringify(uploaded))
  assert.equal(uploaded.pushed, true)

  const back = await a.engine.pull({ dryRun: true })
  assert.equal(back.ok, true, JSON.stringify(back))
  assert.ok(back.diff.some((row) => row.status === 'modified'), 'the first device sees the update as pending')
  const downloaded = await a.engine.pull({ confirm: true })
  assert.equal(downloaded.ok, true, JSON.stringify(downloaded))
  assert.equal(await readProfile(a, 'cordis.patch.yml'), '# written on device B\n')
})

test('only the current snapshot is remote, and the history stays local', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-history')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, `${server.url}/dsh`)
  assert.equal((await a.engine.push()).ok, true)
  await writeProfile(a, 'cordis.patch.yml', PATCH_B)
  assert.equal((await a.engine.push()).ok, true)

  const status = await a.engine.status()
  assert.equal(status.backend, 'webdav')
  assert.equal(status.capabilities.remoteHistory, false, 'the page must not claim remote history')
  assert.equal(status.capabilities.aheadBehind, false)
  assert.match(String(status.remoteTarget), /^http:\/\//)

  const history = await a.engine.history()
  assert.equal(history.ok, true, JSON.stringify(history))
  assert.ok(history.versions.length >= 2, 'this device still keeps its own versions')

  const version = history.versions[0]
  const shown = await a.engine.versionDiff(version.hash)
  assert.equal(shown.ok, true, JSON.stringify(shown))
  assert.ok(shown.files.length > 0)
})

test('a failure names its class without ever naming the password', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-failures')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const url = `${server.url}/dsh`
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, url)
  assert.equal((await a.engine.push()).ok, true)

  const wrong = await makeDevice(root, 'device-wrong')
  await useWebdav(wrong, url, { webdavPassword: `${PASSWORD}-wrong` })
  await assert.rejects(
    () => wrong.engine.pull({ dryRun: true }),
    (error) => {
      assert.equal(error.blocked, 'auth', 'a wrong password is an authentication failure')
      assert.doesNotMatch(String(error.message), /webdav-test-secret/, 'the password never appears in an error')
      return true
    },
  )

  const gone = await startWebdav({ root: path.join(root, 'gone') })
  const deadUrl = `${gone.url}/dsh`
  await gone.close()
  const unreachable = await makeDevice(root, 'device-unreachable')
  await useWebdav(unreachable, deadUrl)
  await assert.rejects(
    () => unreachable.engine.push(),
    (error) => {
      assert.equal(error.blocked, 'unreachable')
      assert.doesNotMatch(String(error.message), /webdav-test-secret/)
      return true
    },
  )
})

test('the password stays on this device and out of the remote snapshot', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-secrets')
  t.after(() => cleanupRoot(root, t))
  const { server, store } = await startCollection(root)
  t.after(() => server.close())
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, `${server.url}/dsh`)
  assert.equal((await a.engine.push()).ok, true)

  const status = await a.engine.status()
  assert.equal(status.config.webdavPassword, undefined, 'the page never receives the password')
  assert.equal(status.config.webdavPasswordSet, true)

  const state = JSON.parse(await readFile(path.join(a.home, 'settings-sync', 'state.json'), 'utf8'))
  assert.equal(state.config.webdavPassword, PASSWORD, 'the device keeps the password to authenticate')
  const mode = (await stat(path.join(a.home, 'settings-sync', 'state.json'))).mode & 0o777
  assert.equal(mode, 0o600, 'the local state file is readable by its owner only')

  for (const rel of await walk(store)) {
    const text = await readFile(path.join(store, ...rel.split('/')), 'utf8')
    assert.doesNotMatch(text, /webdav-test-secret/, `the remote file ${rel} must not carry the password`)
  }
})

+test('an upload reads the remote even when the startup check is off', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-no-autopull')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, `${server.url}/dsh`, { autoPull: false })
  assert.equal((await a.engine.status()).config.autoPull, false)

  const first = await a.engine.push()
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.pushed, true)
  assert.equal(first.seeded, true, 'a WebDAV upload still reads the remote before it publishes')

  await writeProfile(a, 'cordis.patch.yml', '# second upload\n')
  const second = await a.engine.push()
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.pushed, true)
  assert.equal(second.blocked, undefined, 'a remote read without a startup check is not a conflict')
})

test('an upload that loses a race merges once and publishes instead of overwriting', { timeout: 60_000 }, async (t) => {
  const root = await makeRoot('webdav-race')
  t.after(() => cleanupRoot(root, t))
  const { server, store } = await startCollection(root)
  t.after(() => server.close())
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, `${server.url}/dsh`)
  assert.equal((await a.engine.push()).ok, true)

  await writeProfile(a, 'cordis.patch.yml', '# first edit\n')
  assert.equal((await a.engine.push()).ok, true)

  // The next publish sees a precondition failure on its first file write, which
  // is what a device that published between the read and the write produces.
  server.failNext('PUT', 412)
  await writeProfile(a, 'cordis.patch.yml', '# second edit\n')
  const raced = await a.engine.push()
  assert.equal(raced.ok, true, JSON.stringify(raced))
  assert.equal(raced.pushed, true, 'the upload is retried after re-reading the remote')
  assert.equal(raced.blocked, undefined)

  const stored = await readFile(
    path.join(store, 'dsh', 'main', 'profiles', 'web', 'cordis.patch.yml'),
    'utf8',
  )
  assert.equal(stored, '# second edit\n', 'the retried upload carries this device\'s edit')
  assert.equal(await readProfile(a, 'cordis.patch.yml'), '# second edit\n')
})

test('switching to WebDAV keeps the stored git address and does not upload', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-switch')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const remote = await makeBareRemote(root)
  const a = await makeDevice(root, 'device-a')
  await a.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  assert.equal((await a.engine.push()).ok, true)
  const before = await a.engine.status()
  assert.equal(before.backend, 'git')

  const switched = await a.engine.saveConfig({
    backend: 'webdav',
    webdavUrl: `${server.url}/dsh`,
    webdavUsername: USERNAME,
    webdavPassword: PASSWORD,
  })
  assert.equal(switched.backend, 'webdav')
  assert.equal(switched.repoUrl, remote, 'the git address is kept for a switch back')

  const after = await a.engine.status()
  assert.equal(after.backend, 'webdav')
  assert.equal(after.config.repoUrl, remote)
  assert.equal(after.config.webdavPasswordSet, true)

  // Switching never uploads on its own: the WebDAV collection stays empty until
  // the reader asks for an upload.
  const preview = await a.engine.pull({ dryRun: true })
  assert.equal(preview.ok, false)
  assert.equal(preview.blocked, 'no-snapshot')

  const back = await a.engine.saveConfig({ backend: 'git', repoUrl: remote })
  assert.equal(back.backend, 'git')
  const status = await a.engine.status()
  assert.equal(status.backend, 'git')
  assert.equal(status.branch, 'main')
})

test('an environment is a directory, discovered and joined by name', { timeout: 60_000 }, async (t) => {
  const root = await makeRoot('webdav-environments')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const url = `${server.url}/dsh`
  const a = await makeDevice(root, 'device-a')
  const b = await makeDevice(root, 'device-b')
  await useWebdav(a, url)
  assert.equal((await a.engine.push()).ok, true)
  await useWebdav(b, url)

  const created = await a.engine.createEnvironment({ name: 'Company' })
  assert.equal(created.ok, true, JSON.stringify(created))
  const branch = created.branch
  const switched = await a.engine.switchEnvironment({ id: branch })
  assert.equal(switched.ok, true, JSON.stringify(switched))
  await writeProfile(a, 'cordis.patch.yml', '# company only\n- id: company-only\n')
  const pushed = await a.engine.push()
  assert.equal(pushed.ok, true, JSON.stringify(pushed))

  const discovered = await b.engine.discoverEnvironments()
  assert.equal(discovered.ok, true, JSON.stringify(discovered))
  const row = discovered.environments.find((entry) => entry.branch === branch)
  assert.ok(row, 'the new environment is listed with its branch')
  assert.equal(row.name, 'Company')
  assert.equal(row.known, false)

  const joined = await b.engine.joinEnvironment({ branch })
  assert.equal(joined.ok, true, JSON.stringify(joined))
  assert.equal(joined.alreadyKnown, false)
  assert.equal((await b.engine.switchEnvironment({ id: branch })).ok, true)
  const downloaded = await b.engine.pull({ confirm: true })
  assert.equal(downloaded.ok, true, JSON.stringify(downloaded))
  assert.equal(await readProfile(b, 'cordis.patch.yml'), '# company only\n- id: company-only\n')
})

test('another profile never writes into this profile\'s collection', { timeout: 30_000 }, async (t) => {
  const root = await makeRoot('webdav-foreign-profile')
  t.after(() => cleanupRoot(root, t))
  const { server } = await startCollection(root)
  t.after(() => server.close())
  const url = `${server.url}/dsh`
  const a = await makeDevice(root, 'device-a')
  await useWebdav(a, url)
  assert.equal((await a.engine.push()).ok, true)

  const home = path.join(root, 'other', 'home')
  const profileDir = path.join(home, 'profiles', 'cli')
  await seedProfile(profileDir)
  const before = await readProfile({ profileDir }, 'cordis.patch.yml')
  const otherProfile = createEngine({
    home,
    profileName: 'cli',
    profileDir,
    deviceId: 'other-profile',
    dshVersion: '0.2.3-alpha.3',
  })
  await otherProfile.saveConfig({ backend: 'webdav', webdavUrl: url, webdavUsername: USERNAME, webdavPassword: PASSWORD })
  await assert.rejects(
    () => otherProfile.pull({ dryRun: true }),
    (error) => {
      assert.equal(error.blocked, 'foreign-profile')
      return true
    },
  )
  assert.equal(
    await readProfile({ profileDir }, 'cordis.patch.yml'),
    before,
    'a refused download leaves the other profile exactly as it was',
  )
})
