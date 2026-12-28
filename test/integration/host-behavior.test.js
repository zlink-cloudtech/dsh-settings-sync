import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B } from '../support/fixtures.js'
import { call, startPlugin, waitForLog } from '../support/host.js'
import { makeProfile, profilePath, readProfile, readStateFile, writeProfile, writeStateFile } from '../support/profile.js'
import { makeBareRemote, remoteShow } from '../support/remote.js'
import { waitFor } from '../support/wait.js'

async function setup(t, label = 'host-behavior') {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  return root
}

/** An uploader device: started, configured, and seeded into the remote. */
async function seedUploader(t, root, remote) {
  const profile = await makeProfile(root, 'device-a')
  const harness = await startPlugin({ ...profile, name: 'web' })
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  const push = await call(harness, 'push')
  assert.equal(push.body.data.ok, true, JSON.stringify(push.body.data))
  return { profile, harness }
}

test('the startup check reports pending files without writing them', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B, deps: {}, bundles: [] })
  const harness = await startPlugin({ ...profile, name: 'web' }, {
    repoUrl: remote,
    branch: 'main',
    autoPull: true,
  })
  t.after(() => harness.dispose())

  const line = await waitForLog(harness, 'info', /startup check: \d+ file\(s\) available to download/)
  assert.match(line, /startup check/)
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_B, 'a startup check never writes the profile')
})

/** The propagation delay used to age a recorded deadline beyond the interval. */
const twoHoursAgo = () => new Date(Date.now() - 2 * 3_600_000).toISOString()

test('a change on this device waits for the configured interval before it is uploaded', { timeout: 30_000 }, async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await seedUploader(t, root, remote)

  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPush: true })
  await writeProfile(profile, 'cordis.patch.yml', `${PATCH_A}- id: waiting-row\n  config:\n    automatic: true\n`)

  await waitFor(async () => (await readStateFile(profile.home))?.pendingUploadAt, {
    timeoutMs: 10_000,
    intervalMs: 100,
    label: 'the change to be recorded as waiting for the interval',
  })
  await assert.rejects(
    waitFor(
      () => remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml').includes('waiting-row'),
      { timeoutMs: 750, intervalMs: 100, label: 'an upload before the interval elapsed' },
    ),
    /timed out/,
    'an upload inside the interval would make the configured interval meaningless',
  )
})

test('a pending upload that came due while the app was closed runs at startup', { timeout: 30_000 }, async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await seedUploader(t, root, remote)

  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPush: true })
  await writeProfile(profile, 'cordis.patch.yml', `${PATCH_A}- id: closed-row\n  config:\n    automatic: true\n`)
  await waitFor(async () => (await readStateFile(profile.home))?.pendingUploadAt, {
    intervalMs: 100,
    label: 'the change to be recorded as waiting for the interval',
  })

  harness.dispose()
  await writeStateFile(profile.home, { pendingUploadAt: twoHoursAgo() })
  const restarted = await startPlugin({ ...profile, name: 'web' })
  t.after(() => restarted.dispose())

  await waitFor(() => {
    try {
      return remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml').includes('closed-row')
    } catch {
      return false
    }
  }, { timeoutMs: 20_000, intervalMs: 250, label: 'the upload that came due while the app was closed' })
  await waitFor(async () => (await readStateFile(profile.home))?.pendingUploadAt === null, {
    intervalMs: 100,
    label: 'the deadline to be cleared once the deferred upload ran',
  })
})

test('a change made after the recorded interval has elapsed is uploaded right away', { timeout: 30_000 }, async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await seedUploader(t, root, remote)

  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPush: true })
  await writeStateFile(profile.home, { pendingUploadAt: twoHoursAgo() })
  await writeProfile(profile, 'cordis.patch.yml', `${PATCH_A}- id: due-row\n  config:\n    automatic: true\n`)

  await waitFor(() => {
    try {
      return remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml').includes('due-row')
    } catch {
      return false
    }
  }, { timeoutMs: 20_000, intervalMs: 250, label: 'the upload whose interval had already elapsed' })
})

test('an applied package.json runs the profile package manager', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const marker = 'install-ran.txt'
  const profile = await makeProfile(root, 'device-b', {
    patch: PATCH_B,
    deps: { 'dsh-context': '0.1.0' },
  })
  const harness = await startPlugin(
    { ...profile, name: 'web' },
    {},
    {
      packageManager: {
        command: process.execPath,
        args: ['-e', "require('node:fs').writeFileSync('install-ran.txt', 'installed')"],
      },
    },
  )
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
  assert.equal(download.body.data.install?.ok, true)
  assert.equal(await exists(profilePath(profile, marker)), true, 'the configured package manager ran in the profile')
  assert.equal(await readProfile(profile, marker), 'installed')
})

test('a failing install restores the previous configuration and reports why', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const profile = await makeProfile(root, 'device-b', {
    patch: PATCH_B,
    deps: { 'dsh-context': '0.1.0' },
  })
  const harness = await startPlugin(
    { ...profile, name: 'web' },
    {},
    {
      packageManager: {
        command: process.execPath,
        args: ['-e', 'process.exit(3)'],
      },
    },
  )
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.ok, false, 'a download whose install fails is not reported as done')
  assert.equal(download.body.data.blocked, 'install-failed')
  assert.equal(download.body.data.install.ok, false)
  assert.equal(download.body.data.rolledBack, true, 'the previous configuration comes back')
  assert.match(harness.logs.debug.join('\n'), /profile install failed/)
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_B, 'the patch layer is not left half applied')
  assert.equal(JSON.parse(await readProfile(profile, 'package.json')).dependencies['dsh-context'], '0.1.0')
})

test('a patch-only download does not run an install', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile: profileA, harness: harnessA } = await seedUploader(t, root, remote)

  // Only the patch differs: package files stay untouched.
  await writeProfile(profileA, 'cordis.patch.yml', `${PATCH_A}- id: only-patch\n  config:\n    on: true\n`)
  const push = await call(harnessA, 'push')
  assert.equal(push.body.data.ok, true, JSON.stringify(push.body.data))

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B })
  const marker = 'install-ran.txt'
  const harness = await startPlugin(
    { ...profile, name: 'web' },
    {},
    {
      packageManager: {
        command: process.execPath,
        args: ['-e', `require('node:fs').writeFileSync('${marker}', 'installed')`],
      },
    },
  )
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })
  const download = await call(harness, 'pull')
  assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
  assert.equal(download.body.data.install, undefined, 'nothing package-shaped was written')
  assert.equal(await exists(profilePath(profile, marker)), false)
})

test('the DSH install directory is used when no package manager is exposed', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const installDir = path.join(root, 'install')
  await mkdir(path.join(installDir, 'lib'), { recursive: true })
  await writeFile(
    path.join(installDir, 'lib', 'bin.js'),
    "require('node:fs').writeFileSync('install-ran.txt', process.argv.slice(2).join(' '))\n",
    'utf8',
  )
  const previous = process.env.DSH_INSTALL_DIR
  process.env.DSH_INSTALL_DIR = installDir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_INSTALL_DIR
    else process.env.DSH_INSTALL_DIR = previous
  })

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B, deps: { 'dsh-context': '0.1.0' } })
  const harness = await startPlugin({ ...profile, name: 'web' })
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.install?.ok, true, JSON.stringify(download.body.data))
  const invocation = await readProfile(profile, 'install-ran.txt')
  assert.match(invocation, /^plugin --profile web install$/)
})

test('the launcher manifest locates the CLI when the environment does not', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const installDir = path.join(root, 'install')
  await mkdir(path.join(installDir, 'lib'), { recursive: true })
  await writeFile(
    path.join(installDir, 'lib', 'bin.js'),
    "require('node:fs').writeFileSync('install-ran.txt', process.argv.slice(2).join(' '))\n",
    'utf8',
  )
  const anchor = path.join(installDir, 'package.json')
  await writeFile(anchor, `${JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.3-alpha.3' })}\n`, 'utf8')
  // `dsh web` gives a Host no DSH_INSTALL_DIR: it is a variable DSH exports to
  // the shells it spawns, so the CLI has to be derived from the manifest.
  const previous = process.env.DSH_INSTALL_DIR
  delete process.env.DSH_INSTALL_DIR
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_INSTALL_DIR
    else process.env.DSH_INSTALL_DIR = previous
  })

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B, deps: { 'dsh-context': '0.1.0' } })
  const harness = await startPlugin({ ...profile, name: 'web' }, {}, { installAnchor: anchor })
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.install?.ok, true, JSON.stringify(download.body.data))
  assert.match(await readProfile(profile, 'install-ran.txt'), /^plugin --profile web install$/)
})

test('a Host that exposes no installer still installs through the pnpm on PATH', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const bin = path.join(root, 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(path.join(bin, 'pnpm'), '#!/bin/sh\nprintf "%s" "$*" > install-ran.txt\n', { encoding: 'utf8', mode: 0o755 })
  const previousPath = process.env.PATH
  const previousInstallDir = process.env.DSH_INSTALL_DIR
  delete process.env.DSH_INSTALL_DIR
  process.env.PATH = previousPath === undefined ? bin : `${bin}${path.delimiter}${previousPath}`
  t.after(() => {
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    if (previousInstallDir === undefined) delete process.env.DSH_INSTALL_DIR
    else process.env.DSH_INSTALL_DIR = previousInstallDir
  })

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B, deps: { 'dsh-context': '0.1.0' } })
  const harness = await startPlugin({ ...profile, name: 'web' })
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.install?.ok, true, JSON.stringify(download.body.data))
  assert.equal(await readProfile(profile, 'install-ran.txt'), 'install', 'pnpm runs an install inside the profile')
})

test('the launcher CLI is handed this profile home, not an inherited DSH_HOME', async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  await seedUploader(t, root, remote)

  const installDir = path.join(root, 'install')
  await mkdir(path.join(installDir, 'lib'), { recursive: true })
  await writeFile(
    path.join(installDir, 'lib', 'bin.js'),
    "require('node:fs').writeFileSync('install-ran.json', JSON.stringify({ argv: process.argv.slice(2), home: process.env.DSH_HOME ?? null }))\n",
    'utf8',
  )
  const anchor = path.join(installDir, 'package.json')
  await writeFile(anchor, `${JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.3-alpha.3' })}\n`, 'utf8')

  // An inherited DSH_HOME can name another home: a shell started by a different
  // instance, or a stale export. The install still belongs to the profile whose
  // download asked for it, so the variable must not be trusted.
  const previous = { DSH_HOME: process.env.DSH_HOME, DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR }
  process.env.DSH_HOME = path.join(root, 'other-home')
  delete process.env.DSH_INSTALL_DIR
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const profile = await makeProfile(root, 'device-b', { patch: PATCH_B, deps: { 'dsh-context': '0.1.0' } })
  const harness = await startPlugin({ ...profile, name: 'web' }, {}, { installAnchor: anchor })
  t.after(() => harness.dispose())
  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main' })

  const download = await call(harness, 'pull')
  assert.equal(download.body.data.install?.ok, true, JSON.stringify(download.body.data))
  const ran = JSON.parse(await readProfile(profile, 'install-ran.json'))
  assert.deepEqual(ran.argv, ['plugin', '--profile', 'web', 'install'], 'the documented profile install runs')
  assert.equal(ran.home, profile.home, 'the install lands in the profile the download applied to')
})
