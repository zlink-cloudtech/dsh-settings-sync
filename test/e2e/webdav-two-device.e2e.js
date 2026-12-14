/**
 * Two real DSH instances, one WebDAV collection.
 *
 * The git lab covers the Host wiring against a git remote; this one proves the
 * same wiring can be pointed at a collection instead, that the page's route
 * never hands the password back, and that the capability flags degrade.
 *
 * Run only through `pnpm test:e2e`; without the environment gate the suite is
 * skipped so a bare `node --test` never starts DSH.
 */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { after, before, suite, test } from 'node:test'

import { api, bootHost, findDsh, freePort, installBundle, stopHost } from '../support/dsh.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'
import { startWebdav } from '../support/webdav.js'

const REPO = path.join(import.meta.dirname, '..', '..')
const USERNAME = 'lab'
const PASSWORD = 'lab-webdav-secret'
const disabled = process.env.DSH_E2E !== '1'
const PATCH_A = '- id: agent-default-model\n  config:\n    provider: lab-a\n'
const PATCH_B = '- id: agent-default-model\n  config:\n    provider: lab-b\n'

/** Start one isolated lab: two installed, booted Hosts and one WebDAV store. */
async function createLab(root) {
  const store = path.join(root, 'store')
  await mkdir(store, { recursive: true })
  const server = await startWebdav({ root: store, username: USERNAME, password: PASSWORD })

  const homeA = path.join(root, 'home-a')
  const homeB = path.join(root, 'home-b')
  await mkdir(homeA, { recursive: true })
  await mkdir(homeB, { recursive: true })
  installBundle(homeA, REPO)
  installBundle(homeB, REPO)
  await mkdir(path.join(homeA, 'profiles', 'web'), { recursive: true })
  await writeFile(path.join(homeA, 'profiles', 'web', 'cordis.patch.yml'), PATCH_A, 'utf8')

  let a
  try {
    a = await bootHost({ home: homeA, port: await freePort(), logPath: path.join(root, 'boot-a.log') })
  } catch (error) {
    await server.close()
    throw error
  }
  try {
    const b = await bootHost({ home: homeB, port: await freePort(), logPath: path.join(root, 'boot-b.log') })
    return { root, store, server, homeA, homeB, a, b }
  } catch (error) {
    await stopHost(a)
    await server.close()
    throw error
  }
}

/** Point one running Host at the collection. */
async function useWebdav(host, url, overrides = {}) {
  const { status, body } = await api(host.port, 'saveConfig', {
    backend: 'webdav',
    webdavUrl: url,
    webdavUsername: USERNAME,
    webdavPassword: PASSWORD,
    branch: 'main',
    autoPull: true,
    ...overrides,
  })
  assert.equal(status, 200, JSON.stringify(body))
  assert.equal(body.ok, true, JSON.stringify(body))
  return body.data
}

suite('two-device WebDAV sync', {
  skip: disabled ? 'set DSH_E2E=1 (pnpm test:e2e) to run the real-DSH end-to-end suite' : false,
  timeout: 300_000,
}, () => {
  /** @type {Awaited<ReturnType<typeof createLab>> | undefined} */
  let lab
  /** @type {string | undefined} */
  let root

  before(async () => {
    if (disabled) return
    findDsh()
    root = await makeRoot('webdav-e2e')
  })

  after(async () => {
    if (lab) {
      await stopHost(lab.a)
      await stopHost(lab.b)
      await lab.server.close()
      lab = undefined
    }
    if (root) await cleanupRoot(root)
  })

  test('a WebDAV collection carries a snapshot between two real Hosts', async (t) => {
    if (disabled) return t.skip('e2e disabled')
    lab ??= await createLab(root)
    const url = `${lab.server.url}/dsh`

    await useWebdav(lab.a, url)
    await writeFile(path.join(lab.homeA, 'profiles', 'web', 'cordis.patch.yml'), PATCH_A, 'utf8')
    const first = await api(lab.a.port, 'push')
    assert.equal(first.body.data.ok, true, JSON.stringify(first.body.data))
    assert.equal(first.body.data.seeded, true, 'the first upload creates the collection path')

    await useWebdav(lab.b, url)
    const preview = await api(lab.b.port, 'pull', { dryRun: true })
    assert.equal(preview.body.data.ok, true, JSON.stringify(preview.body.data))
    assert.ok((preview.body.data.diff ?? []).length > 0, 'the second Host sees a snapshot to download')

    const applied = await api(lab.b.port, 'pull', { confirm: true })
    assert.equal(applied.body.data.ok, true, JSON.stringify(applied.body.data))
    assert.equal(
      await readFile(path.join(lab.homeB, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
      await readFile(path.join(lab.homeA, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
      'the downloaded configuration is the one device A uploaded',
    )

    const status = (await api(lab.b.port, 'status')).body.data
    assert.equal(status.backend, 'webdav')
    assert.equal(status.capabilities.remoteHistory, false, 'the page is told there is no remote history')
    assert.equal(status.config.webdavPasswordSet, true)
    assert.equal(status.config.webdavPassword, undefined, 'the route never returns the password')
    assert.match(String(status.remoteTarget), /^http:\/\//)
    assert.doesNotMatch(JSON.stringify(status), new RegExp(PASSWORD), 'the page payload carries no password')

    await writeFile(path.join(lab.homeB, 'profiles', 'web', 'cordis.patch.yml'), PATCH_B, 'utf8')
    const second = await api(lab.b.port, 'push')
    assert.equal(second.body.data.ok, true, JSON.stringify(second.body.data))

    const back = await api(lab.a.port, 'pull', { confirm: true })
    assert.equal(back.body.data.ok, true, JSON.stringify(back.body.data))
    assert.equal(
      await readFile(path.join(lab.homeA, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
      PATCH_B,
    )
  })
})
