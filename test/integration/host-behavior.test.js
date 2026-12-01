import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { PATCH_A, PATCH_B } from '../support/fixtures.js'
import { call, startPlugin, waitForLog } from '../support/host.js'
import { makeProfile, profilePath, readProfile, writeProfile } from '../support/profile.js'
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

test('a synced file edited on this device is uploaded after the debounce', { timeout: 30_000 }, async (t) => {
  const root = await setup(t)
  const remote = await makeBareRemote(root)
  const { profile, harness } = await seedUploader(t, root, remote)

  await call(harness, 'saveConfig', { repoUrl: remote, branch: 'main', autoPush: true, debounceMs: 1000 })
  await writeProfile(profile, 'cordis.patch.yml', `${PATCH_A}- id: auto-row\n  config:\n    automatic: true\n`)

  await waitFor(() => {
    try {
      return remoteShow(remote, 'main', 'profiles/web/cordis.patch.yml').includes('auto-row')
    } catch {
      return false
    }
  }, { timeoutMs: 20_000, intervalMs: 250, label: 'the debounced automatic upload' })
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

test('a failing install is reported without failing the download', async (t) => {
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
  assert.equal(download.body.data.ok, true, 'the files are applied even when the install fails')
  assert.equal(download.body.data.install.ok, false)
  assert.match(harness.logs.debug.join('\n'), /profile install failed/)
  assert.equal(await readProfile(profile, 'cordis.patch.yml'), PATCH_A)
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
