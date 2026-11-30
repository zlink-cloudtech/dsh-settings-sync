import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { apply } from '../index.js'

process.env.GIT_AUTHOR_NAME = 'dsh-settings-sync test'
process.env.GIT_AUTHOR_EMAIL = 'test@example.invalid'
process.env.GIT_COMMITTER_NAME = 'dsh-settings-sync test'
process.env.GIT_COMMITTER_EMAIL = 'test@example.invalid'

const ORIGIN = 'http://127.0.0.1:3080'

const PATCH = `# profile patch
- id: agent-default-model
  config:
    provider: magpie
`

/**
 * A stand-in for the Harness context: only the members this plugin touches.
 * @param {{ home: string, dir: string, name: string, origin?: string }} profile
 */
function fakeContext(profile) {
  /** @type {Map<string, { path: string, handler: Function }>} */
  const routes = new Map()
  /** @type {Array<() => unknown>} */
  const disposers = []
  const ctx = {
    profileContext: { home: profile.home, dir: profile.dir, name: profile.name },
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(deps, callback) {
      callback(ctx)
      return () => undefined
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
      getOrigin() {
        return profile.origin ?? ORIGIN
      },
    },
  }
  return { ctx, routes, dispose: () => disposers.forEach((fn) => fn()) }
}

/**
 * POST one JSON body to the plugin's route and resolve its response.
 * @param {{ routes: Map<string, { handler: Function }> }} harness
 * @param {object} body
 * @param {{ host?: string, origin?: string }} [headers]
 */
async function call(harness, body, headers = {}) {
  const route = harness.routes.get('/settings-sync/api')
  assert.ok(route, 'the plugin registered its API route')
  const request = {
    method: 'POST',
    headers: { host: '127.0.0.1:3080', origin: ORIGIN, ...headers },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body))
    },
  }
  const chunks = []
  let ended
  const done = new Promise((resolve) => {
    ended = resolve
  })
  const response = {
    writableEnded: false,
    statusCode: 0,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers
    },
    end(payload) {
      if (payload) chunks.push(payload)
      this.writableEnded = true
      ended()
    },
  }
  route.handler(request, response)
  await done
  const text = chunks.join('')
  return { status: response.statusCode, body: text ? JSON.parse(text) : undefined }
}

/** One profile directory with the files the plugin syncs. */
async function makeProfile(root, name, patch = PATCH) {
  const home = path.join(root, name, 'home')
  const dir = path.join(home, 'profiles', 'web')
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: { 'dsh-context': '0.87.2' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }, null, 2)}\n`,
  )
  await writeFile(path.join(dir, 'cordis.patch.yml'), patch)
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  await writeFile(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - .\n')
  return { home, dir }
}

test('the route answers status, persists configuration, and refuses a foreign host', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-host-'))
  const profile = await makeProfile(root, 'device-a')
  const harness = fakeContext({ ...profile, name: 'web' })
  apply(harness.ctx, {})
  await new Promise((resolve) => setTimeout(resolve, 50))

  const status = await call(harness, { method: 'status' })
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

  const saved = await call(harness, { method: 'saveConfig', params: { repoUrl: '/tmp/x.git', branch: 'trunk', autoPush: true } })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.data.config.branch, 'trunk')
  assert.equal(saved.body.data.config.autoPush, true)

  const foreign = await call(harness, { method: 'status' }, { host: 'evil.example:3080', origin: 'http://evil.example:3080' })
  assert.equal(foreign.status, 403)
  assert.equal(foreign.body.ok, false)

  const crossSite = await call(harness, { method: 'status' }, { origin: 'http://evil.example' })
  assert.equal(crossSite.status, 403)

  const unknown = await call(harness, { method: 'nope' })
  assert.equal(unknown.status, 400)
  harness.dispose()
})

test('upload then download moves configuration between two devices through the route', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-host-'))
  const remote = path.join(root, 'remote.git')
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'ignore' })

  const profileA = await makeProfile(root, 'device-a')
  const profileB = await makeProfile(root, 'device-b', '[]\n')
  const a = fakeContext({ ...profileA, name: 'web' })
  const b = fakeContext({ ...profileB, name: 'web' })
  apply(a.ctx, {})
  apply(b.ctx, {})
  await new Promise((resolve) => setTimeout(resolve, 50))

  for (const harness of [a, b]) {
    await call(harness, { method: 'saveConfig', params: { repoUrl: remote, branch: 'main', autoPull: true } })
  }

  const upload = await call(a, { method: 'push' })
  assert.equal(upload.status, 200, JSON.stringify(upload.body))
  assert.equal(upload.body.data.ok, true)
  assert.equal(upload.body.data.pushed, true)

  const preview = await call(b, { method: 'pull', params: { dryRun: true } })
  assert.equal(preview.body.data.diff.length, 1, 'the differing file is reported before writing')

  const download = await call(b, { method: 'pull', params: {} })
  assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
  assert.equal(download.body.data.restartRequired, true)
  assert.equal(await readFile(path.join(profileB.dir, 'cordis.patch.yml'), 'utf8'), PATCH)
  assert.ok(download.body.data.backupDir, 'a backup directory is recorded')

  // The rollback point the download recorded is reachable through the same route.
  const statusB = await call(b, { method: 'status' })
  assert.equal(statusB.body.data.rollback.dir, download.body.data.backupDir)
  const beforePatch = await readFile(path.join(profileB.dir, 'cordis.patch.yml'), 'utf8')
  const undo = await call(b, { method: 'rollback' })
  assert.equal(undo.body.data.ok, true, JSON.stringify(undo.body.data))
  assert.equal(undo.body.data.restartRequired, true)
  assert.equal(await readFile(path.join(profileB.dir, 'cordis.patch.yml'), 'utf8'), '[]\n')
  assert.notEqual(await readFile(path.join(profileB.dir, 'cordis.patch.yml'), 'utf8'), beforePatch)
  const replay = await call(b, { method: 'rollback' })
  assert.equal(replay.body.ok, false)
  assert.equal(replay.body.data.blocked, 'nothing-to-roll-back')
  // Re-download for the credential check below, which needs B back in sync.
  await call(b, { method: 'pull', params: { force: true } })

  // A credential-shaped edit cannot be uploaded through the route.
  await writeFile(
    path.join(profileA.dir, 'cordis.patch.yml'),
    `${PATCH}    headers:\n      Authorization: "Bearer abcdefghijklmnopqrstuvwxyz"\n`,
  )
  const refused = await call(a, { method: 'push' })
  assert.equal(refused.body.data.ok, false)
  assert.equal(refused.body.data.blocked, 'secrets')
  assert.equal(refused.body.data.findings.length, 1)

  a.dispose()
  b.dispose()
})

test('a download with nothing configured leaves the profile intact', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-host-'))
  const profile = await makeProfile(root, 'device-only')
  const before = await readFile(path.join(profile.dir, 'cordis.patch.yml'), 'utf8')
  const harness = fakeContext({ ...profile, name: 'web' })
  apply(harness.ctx, {})
  await new Promise((resolve) => setTimeout(resolve, 50))

  const preview = await call(harness, { method: 'pull', params: { dryRun: true } })
  assert.equal(preview.status, 200)
  assert.equal(preview.body.ok, false)
  assert.equal(preview.body.data.blocked, 'no-snapshot')

  const applyResult = await call(harness, { method: 'pull', params: {} })
  assert.equal(applyResult.body.ok, false)
  assert.equal(applyResult.body.data.blocked, 'no-snapshot')

  for (const file of ['package.json', 'cordis.patch.yml', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    assert.ok(await readFile(path.join(profile.dir, file), 'utf8'), `${file} still exists`)
  }
  assert.equal(await readFile(path.join(profile.dir, 'cordis.patch.yml'), 'utf8'), before)
  harness.dispose()
})

test('the route asks before a first download replaces a configured profile', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'settings-sync-host-'))
  const remote = path.join(root, 'remote.git')
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'ignore' })

  const profileA = await makeProfile(root, 'device-a')
  // This device already has a patch row of its own and was never synced.
  const profileC = await makeProfile(root, 'device-c', '# mine\n- id: agent-default-model\n  config:\n    provider: local\n')
  const a = fakeContext({ ...profileA, name: 'web' })
  const c = fakeContext({ ...profileC, name: 'web' })
  apply(a.ctx, {})
  apply(c.ctx, {})
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const harness of [a, c]) {
    await call(harness, { method: 'saveConfig', params: { repoUrl: remote, branch: 'main' } })
  }
  await call(a, { method: 'push' })

  const before = await readFile(path.join(profileC.dir, 'cordis.patch.yml'), 'utf8')
  const refused = await call(c, { method: 'pull', params: {} })
  assert.equal(refused.status, 200)
  assert.equal(refused.body.ok, false)
  assert.equal(refused.body.data.blocked, 'confirm')
  assert.equal(refused.body.data.reason, 'first-apply')
  assert.equal(refused.body.data.ownConfig.patchRows, 1)
  assert.equal(await readFile(path.join(profileC.dir, 'cordis.patch.yml'), 'utf8'), before)

  const confirmed = await call(c, { method: 'pull', params: { confirm: true } })
  assert.equal(confirmed.body.data.ok, true, JSON.stringify(confirmed.body.data))
  assert.equal(await readFile(path.join(profileC.dir, 'cordis.patch.yml'), 'utf8'), PATCH)

  a.dispose()
  c.dispose()
})
