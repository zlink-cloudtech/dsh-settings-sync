/**
 * Two real DSH instances, one bare git remote.
 *
 * Everything here runs against isolated `DSH_HOME` directories under one
 * test-owned root: the plugin is installed as a linked bundle, both Hosts boot
 * for real, and the page's HTTP route drives upload, download, rollback, and
 * the guard rails. Only the rendered page is out of scope; use
 * `DSH_E2E_KEEP=1 pnpm test:e2e` for the manual GUI checklist in
 * `test/AGENTS.md`.
 *
 * Run only through `pnpm test:e2e`; `verify` skips without the environment
 * gate so a bare `node --test` never starts DSH.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { after, before, suite, test } from 'node:test'

import {
  api,
  bootHost,
  bootUrl,
  dumpConfig,
  findDsh,
  freePort,
  installBundle,
  stopHost,
} from '../support/dsh.js'
import { cleanupRoot, exists, makeRoot } from '../support/paths.js'

const REPO = path.join(import.meta.dirname, '..', '..')
const KEEP = process.env.DSH_E2E_KEEP === '1'
const LAB_PATCH = `# profile patch written on device A
- id: agent-default-model
  config:
    provider: lab-magpie
    model: "midea/volcengine-deepseek-v4.1-flash"
`

/** The local calendar day of one instant, the way the version filter names days. */
function localDay(instant) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`
}

/** The remote HEAD of one file, as a person would inspect it. */
function remoteFile(remote, rel, branch = 'main') {
  return execFileSync('git', ['--git-dir', remote, 'show', `${branch}:${rel}`], { encoding: 'utf8' })
}

function remoteBranchExists(remote, branch = 'main') {
  try {
    execFileSync('git', ['--git-dir', remote, 'rev-parse', '--verify', branch], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function syncRepo(home) {
  return path.join(home, 'settings-sync', 'repo')
}

function profilePath(home, file) {
  return path.join(home, 'profiles', 'web', file)
}

async function readProfile(home, file) {
  return await readFile(profilePath(home, file), 'utf8')
}

async function writeProfile(home, file, content) {
  await writeFile(profilePath(home, file), content, 'utf8')
}

/** Start one isolated lab: two installed, booted Hosts and one bare remote. */
async function createLab(root) {
  const remote = path.join(root, 'remote.git')
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'ignore' })

  const homeA = path.join(root, 'home-a')
  const homeB = path.join(root, 'home-b')
  await mkdir(homeA, { recursive: true })
  await mkdir(homeB, { recursive: true })
  installBundle(homeA, REPO)
  installBundle(homeB, REPO)
  await writeProfile(homeA, 'cordis.patch.yml', LAB_PATCH)

  const a = await bootHost({ home: homeA, port: await freePort(), logPath: path.join(root, 'boot-a.log') })
  try {
    const b = await bootHost({ home: homeB, port: await freePort(), logPath: path.join(root, 'boot-b.log') })
    return { root, remote, homeA, homeB, a, b }
  } catch (error) {
    await stopHost(a)
    throw error
  }
}

const disabled = process.env.DSH_E2E !== '1'

suite('two-device settings sync', {
  skip: disabled ? 'set DSH_E2E=1 (pnpm test:e2e) to run the real-DSH end-to-end suite' : false,
  timeout: 300_000,
}, () => {
  /** @type {Awaited<ReturnType<typeof createLab>> | undefined} */
  let lab
  /** @type {string | undefined} */
  let root

  before(async () => {
    const version = findDsh()
    assert.ok(
      version,
      `the 'dsh' executable is required for the end-to-end suite (DSH_BIN=${process.env.DSH_BIN ?? 'dsh'})`,
    )
    root = await makeRoot('e2e')
    lab = await createLab(root)
  })

  after(async (t) => {
    if (!lab) {
      // A partial lab still owns its root; stop what was started and clean up.
      if (root && !KEEP) await cleanupRoot(root, t)
      return
    }
    const { a, b } = lab
    if (KEEP) {
      t.diagnostic(`kept two isolated Hosts running:`)
      t.diagnostic(`  A ${bootUrl(a.logPath) ?? a.url}  (pid ${a.child.pid}, log ${a.logPath})`)
      t.diagnostic(`  B ${bootUrl(b.logPath) ?? b.url}  (pid ${b.child.pid}, log ${b.logPath})`)
      t.diagnostic(`  lab root ${lab.root}`)
      t.diagnostic(`  stop with: kill ${a.child.pid} ${b.child.pid}`)
      return
    }
    await stopHost(a)
    await stopHost(b)
    await cleanupRoot(lab.root, t)
  })

  test('an unconfigured device refuses a download instead of clearing its profile', async () => {
    const isolation = await api(lab.a.port, 'status')
    assert.ok(isolation.body.data.profileDir.startsWith(lab.homeA),
      'the instance is bound to its isolated DSH_HOME, not an inherited profile')
    const before = await readProfile(lab.homeA, 'cordis.patch.yml')
    const result = await api(lab.a.port, 'pull', {})
    assert.equal(result.body.data.ok, false)
    assert.equal(result.body.data.blocked, 'no-snapshot')
    assert.equal(await readProfile(lab.homeA, 'cordis.patch.yml'), before)
    assert.ok(await exists(profilePath(lab.homeA, 'package.json')))
  })

  test('an empty remote refuses a download and then accepts the first upload', async () => {
    const saved = await api(lab.a.port, 'saveConfig', { repoUrl: lab.remote, branch: 'main', autoPull: true })
    assert.equal(saved.body.data.ok, true, JSON.stringify(saved.body.data))

    const empty = await api(lab.a.port, 'pull', {})
    assert.equal(empty.body.data.blocked, 'no-snapshot')
    assert.equal(empty.body.data.emptyRemote, true, 'the refusal names the empty repository')
    assert.match(await readProfile(lab.homeA, 'cordis.patch.yml'), /lab-magpie/)

    const status = await api(lab.a.port, 'status')
    assert.equal(status.body.data.hasSnapshot, false)
    assert.equal(status.body.data.config.repoUrl, lab.remote)

    const push = await api(lab.a.port, 'push', {})
    assert.equal(push.body.data.ok, true, JSON.stringify(push.body.data))
    assert.equal(push.body.data.seeded, true, 'the first upload seeds the empty repository')
    assert.ok(remoteBranchExists(lab.remote))
    assert.match(remoteFile(lab.remote, 'profiles/web/cordis.patch.yml'), /lab-magpie/)
    const seeded = await api(lab.a.port, 'status')
    assert.equal(seeded.body.data.hasSnapshot, true)
    assert.equal(typeof seeded.body.data.compatibility?.runtimeVersion, 'string',
      'the Host resolves the running DSH version from the launcher anchor')
    assert.equal(seeded.body.data.compatibility.status, 'ok',
      'a fresh profile only selects plugins this DSH accepts')
  })

  test('device B previews, downloads, and composes the uploaded configuration', async () => {
    // A package file only device A carries, so the download has to write it and
    // therefore run the profile install as well.
    await writeProfile(
      lab.homeA,
      'pnpm-workspace.yaml',
      `${await readProfile(lab.homeA, 'pnpm-workspace.yaml')}# written by the download test\n`,
    )
    const reseeded = await api(lab.a.port, 'push', {})
    assert.equal(reseeded.body.data.ok, true, JSON.stringify(reseeded.body.data))

    await api(lab.b.port, 'saveConfig', { repoUrl: lab.remote, branch: 'main' })
    const preview = await api(lab.b.port, 'pull', { dryRun: true })
    assert.equal(preview.body.data.ok, true, JSON.stringify(preview.body.data))
    assert.ok(preview.body.data.diff.length > 0, 'the preview lists the differing files')
    assert.doesNotMatch(await readProfile(lab.homeB, 'cordis.patch.yml'), /lab-magpie/,
      'a preview writes nothing')

    const download = await api(lab.b.port, 'pull', {})
    assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
    assert.equal(download.body.data.restartRequired, true)
    assert.ok(download.body.data.backupDir)
    assert.equal(
      download.body.data.install?.ok,
      true,
      `the download installs the downloaded packages: ${download.body.data.install?.log ?? 'no install ran'}`,
    )
    assert.equal(await readProfile(lab.homeB, 'cordis.patch.yml'), LAB_PATCH)
    assert.equal(await readProfile(lab.homeB, 'package.json'), await readProfile(lab.homeA, 'package.json'))

    // Composition is what actually loads the downloaded rows: restart B and ask
    // the launcher to dump the composed profile.
    await stopHost(lab.b)
    const composed = dumpConfig(lab.homeB)
    assert.match(composed, /lab-magpie/, 'the downloaded row reaches the composed profile')
    lab.b = await bootHost({
      home: lab.homeB,
      port: await freePort(),
      logPath: path.join(lab.root, 'boot-b-2.log'),
    })
  })

  test('a credential-shaped edit is refused and never reaches the remote', async () => {
    await writeProfile(
      lab.homeA,
      'cordis.patch.yml',
      `${LAB_PATCH}    headers:\n      Authorization: "Bearer ${'n'.repeat(24)}"\n`,
    )
    const refused = await api(lab.a.port, 'push', {})
    assert.equal(refused.body.data.ok, false)
    assert.equal(refused.body.data.blocked, 'secrets')
    assert.equal(refused.body.data.findings.length >= 1, true)
    assert.doesNotMatch(remoteFile(lab.remote, 'profiles/web/cordis.patch.yml'), /leaked/)
    const leftovers = execFileSync('git', ['-C', syncRepo(lab.homeA), 'status', '--porcelain'], { encoding: 'utf8' })
    assert.equal(leftovers.trim(), '', 'the refused snapshot is cleaned out of the worktree')

    await writeProfile(lab.homeA, 'cordis.patch.yml', LAB_PATCH)
  })

  test('an unsynced local edit asks before a download replaces it', async () => {
    await writeProfile(lab.homeA, 'pnpm-workspace.yaml', 'packages:\n  - .\nallowBuilds:\n  ssh2: true\n')
    const upload = await api(lab.a.port, 'push', {})
    assert.equal(upload.body.data.ok, true, JSON.stringify(upload.body.data))

    await writeProfile(lab.homeB, 'pnpm-workspace.yaml', 'packages:\n  - .\nallowBuilds:\n  cpu-features: true\n')
    const drift = await api(lab.b.port, 'pull', {})
    assert.equal(drift.body.data.blocked, 'drift')
    const forced = await api(lab.b.port, 'pull', { force: true })
    assert.equal(forced.body.data.ok, true, JSON.stringify(forced.body.data))
    assert.match(await readProfile(lab.homeB, 'pnpm-workspace.yaml'), /ssh2: true/)
    assert.match(await readFile(path.join(forced.body.data.backupDir, 'pnpm-workspace.yaml'), 'utf8'), /cpu-features/,
      'the replaced file is recoverable from the backup')
  })

  test('a download mirrors a deletion, and rollback restores it', async () => {
    const repo = syncRepo(lab.homeA)
    execFileSync('git', ['-C', repo, 'rm', '-q', 'profiles/web/pnpm-workspace.yaml'])
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'drop the workspace file'])
    execFileSync('git', ['-C', repo, 'push', '-q', 'origin', 'main'])

    const mirrored = await api(lab.b.port, 'pull', {})
    assert.equal(mirrored.body.data.ok, true, JSON.stringify(mirrored.body.data))
    assert.deepEqual(mirrored.body.data.removed, ['pnpm-workspace.yaml'])
    assert.equal(await exists(profilePath(lab.homeB, 'pnpm-workspace.yaml')), false)
    assert.match(await readFile(path.join(mirrored.body.data.backupDir, 'pnpm-workspace.yaml'), 'utf8'), /ssh2/,
      'the deleted file is in the backup')

    const undo = await api(lab.b.port, 'rollback', {})
    assert.equal(undo.body.data.ok, true, JSON.stringify(undo.body.data))
    assert.match(await readProfile(lab.homeB, 'pnpm-workspace.yaml'), /ssh2/)
    const after = await api(lab.b.port, 'status')
    assert.notEqual(after.body.data.rollback?.dir, mirrored.body.data.backupDir, 'the used point is dropped')
  })

  test('a configured device that never synced asks before the first download', async () => {
    await rm(path.join(lab.homeB, 'settings-sync', 'state.json'), { force: true })
    await writeProfile(
      lab.homeB,
      'cordis.patch.yml',
      `${await readProfile(lab.homeB, 'cordis.patch.yml')}- id: local-own-row\n  config:\n    mine: true\n`,
    )

    const first = await api(lab.b.port, 'pull', {})
    assert.equal(first.body.data.blocked, 'confirm')
    assert.equal(first.body.data.reason, 'first-apply')
    assert.ok(first.body.data.ownConfig.patchRows >= 1, 'the confirmation lists the local configuration')
    assert.match(await readProfile(lab.homeB, 'cordis.patch.yml'), /local-own-row/, 'nothing is written before consent')

    const confirmed = await api(lab.b.port, 'pull', { confirm: true })
    assert.equal(confirmed.body.data.ok, true, JSON.stringify(confirmed.body.data))
    assert.doesNotMatch(await readProfile(lab.homeB, 'cordis.patch.yml'), /local-own-row/)
  })

  test('a plugin data file travels to the other device through the route', async () => {
    const content = '{"unit":{"version":1},"global":{"initialized":true}}\n'
    await api(lab.a.port, 'saveConfig', { repoUrl: lab.remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
    await mkdir(path.join(lab.homeA, 'storages'), { recursive: true })
    await writeFile(path.join(lab.homeA, 'storages', 'workspace.json'), content, 'utf8')
    const upload = await api(lab.a.port, 'push', {})
    assert.equal(upload.body.data.ok, true, JSON.stringify(upload.body.data))

    // The second device keeps an empty list: the repository alone says what to restore.
    await api(lab.b.port, 'saveConfig', { repoUrl: lab.remote, branch: 'main', dataPaths: [] })
    const download = await api(lab.b.port, 'pull', {})
    assert.equal(download.body.data.ok, true, JSON.stringify(download.body.data))
    assert.equal(
      await readFile(path.join(lab.homeB, 'storages', 'workspace.json'), 'utf8'),
      content,
      'the data file arrives even though this device never picked the path',
    )

    const status = await api(lab.b.port, 'status')
    const row = status.body.data.dataPaths.find((entry) => entry.key === 'storages/workspace.json')
    assert.ok(row, 'the page lists the restored path')
    assert.equal(row.exists, true)
  })

  test('the version list restores an earlier configuration', async () => {
    // Two versions whose content this test controls: the marker survives only
    // in the first one, so a restore of it is observable.
    const marked = LAB_PATCH + '# marker for the version test\n'
    await writeProfile(lab.homeA, 'cordis.patch.yml', marked)
    const first = await api(lab.a.port, 'push', {})
    assert.equal(first.body.data.ok, true, JSON.stringify(first.body.data))
    const firstHead = await api(lab.a.port, 'status')
    const firstShort = String(firstHead.body.data.head).split(' ')[0]

    await writeProfile(lab.homeA, 'cordis.patch.yml', LAB_PATCH)
    const second = await api(lab.a.port, 'push', {})
    assert.equal(second.body.data.ok, true, JSON.stringify(second.body.data))

    // The other device fetches both versions; its files already match the tip.
    const synced = await api(lab.b.port, 'pull', {})
    assert.equal(synced.body.data.ok, true, JSON.stringify(synced.body.data))

    const listed = await api(lab.a.port, 'history', { limit: 50 })
    assert.equal(listed.body.data.ok, true, JSON.stringify(listed.body.data))
    const versions = listed.body.data.versions
    assert.ok(versions.length >= 3, 'every upload and the dropped file are versions')
    assert.equal(versions[0].hash.startsWith(versions[0].short), true)
    assert.ok(versions[0].files.length > 0, 'a version names the files it changed')

    const markedVersion = versions.find((version) => version.short === firstShort)
    assert.ok(markedVersion, 'the version list names the recorded upload')

    // The page's two filter dimensions, over the real route.
    const day = localDay(new Date(versions[0].at))
    const byDay = await api(lab.a.port, 'history', { from: day, to: day })
    assert.equal(byDay.body.data.ok, true, JSON.stringify(byDay.body.data))
    assert.equal(byDay.body.data.versions.some((version) => version.hash === versions[0].hash), true,
      'the day this device uploaded lists that upload')
    const oldDay = await api(lab.a.port, 'history', { from: '2000-01-01', to: '2000-01-02' })
    assert.deepEqual(oldDay.body.data.versions, [], 'a day with no upload lists nothing')
    const byVerdict = await api(lab.a.port, 'history', { compatibility: [versions[0].compatibility.status] })
    assert.equal(byVerdict.body.data.ok, true, JSON.stringify(byVerdict.body.data))
    assert.equal(byVerdict.body.data.versions.length >= 1, true, 'the verdict the list shows can be filtered by')
    const invalid = await api(lab.a.port, 'history', { from: '2000-02-30' })
    assert.equal(invalid.body.ok, false)
    assert.equal(invalid.body.data.blocked, 'invalid-filter')
    const diff = await api(lab.a.port, 'versionDiff', { commit: markedVersion.hash })
    assert.equal(diff.body.data.ok, true, JSON.stringify(diff.body.data))
    assert.match(diff.body.data.patch, /marker for the version test/, 'the diff shows the lines that upload added')
    const preview = await api(lab.b.port, 'restoreVersion', { commit: markedVersion.hash, dryRun: true })
    assert.equal(preview.body.data.ok, true, JSON.stringify(preview.body.data))
    // The lockfile is an install artifact and may differ between devices; the
    // edited configuration file is what this test is about.
    assert.equal(preview.body.data.willWrite.includes('cordis.patch.yml'), true)
    assert.deepEqual(preview.body.data.willDelete, [])

    const restored = await api(lab.b.port, 'restoreVersion', { commit: markedVersion.hash, confirm: true })
    assert.equal(restored.body.data.ok, true, JSON.stringify(restored.body.data))
    assert.match(await readProfile(lab.homeB, 'cordis.patch.yml'), /marker for the version test/)
    assert.ok(restored.body.data.backupDir, 'a restore leaves a rollback point')

    const undo = await api(lab.b.port, 'rollback', {})
    assert.equal(undo.body.data.ok, true, JSON.stringify(undo.body.data))
    assert.doesNotMatch(await readProfile(lab.homeB, 'cordis.patch.yml'), /marker for the version test/,
      'rollback returns the profile to the state before the restore')
  })

  test('a named environment travels to the other device as its own channel', async () => {
    const created = await api(lab.a.port, 'createEnvironment', { name: '公司' })
    assert.equal(created.body.data.ok, true, JSON.stringify(created.body.data))
    const branch = created.body.data.branch
    const selected = await api(lab.a.port, 'switchEnvironment', { id: branch })
    assert.equal(selected.body.data.ok, true, JSON.stringify(selected.body.data), 'creating registers the channel; the switch is what selects it')
    await writeProfile(lab.homeA, 'cordis.patch.yml', `${LAB_PATCH}# only in the company environment\n`)
    const upload = await api(lab.a.port, 'push', {})
    assert.equal(upload.body.data.ok, true, JSON.stringify(upload.body.data))
    assert.equal(upload.body.data.environment.name, '公司')
    assert.match(remoteFile(lab.remote, 'profiles/web/cordis.patch.yml', branch), /only in the company environment/,
      'the upload went to the environment branch')
    assert.doesNotMatch(remoteFile(lab.remote, 'profiles/web/cordis.patch.yml', 'main'), /only in the company environment/,
      'the default channel is untouched')

    const discovered = await api(lab.b.port, 'discoverEnvironments', {})
    assert.equal(discovered.body.data.ok, true, JSON.stringify(discovered.body.data))
    const entry = discovered.body.data.environments.find((row) => row.branch === branch)
    assert.equal(entry?.name, '公司', 'the other device sees the display name, not only a branch')

    const joined = await api(lab.b.port, 'joinEnvironment', { branch })
    assert.equal(joined.body.data.ok, true, JSON.stringify(joined.body.data))
    const joinedStatus = await api(lab.b.port, 'status')
    assert.equal(joinedStatus.body.data.environment.branch, 'main', 'joining leaves the current channel alone')
    const switched = await api(lab.b.port, 'switchEnvironment', { id: branch })
    assert.equal(switched.body.data.ok, true, JSON.stringify(switched.body.data))
    const status = await api(lab.b.port, 'status')
    assert.equal(status.body.data.environment.name, '公司')

    const listed = await api(lab.b.port, 'history', { limit: 50 })
    assert.equal(listed.body.data.ok, true, JSON.stringify(listed.body.data))
    assert.ok(listed.body.data.versions.length > 0, 'a newly joined environment lists its remote versions before any download')

    const checked = await api(lab.b.port, 'pull', { dryRun: true })
    assert.equal(checked.body.data.ok, true, JSON.stringify(checked.body.data))
    assert.equal(checked.body.data.environment.name, '公司', 'the check compares the selected environment')
    assert.equal(checked.body.data.diff.some((row) => row.file === 'cordis.patch.yml'), true)

    const applied = await api(lab.b.port, 'pull', { confirm: true })
    assert.equal(applied.body.data.ok, true, JSON.stringify(applied.body.data))
    assert.match(await readProfile(lab.homeB, 'cordis.patch.yml'), /only in the company environment/)
    const history = await api(lab.b.port, 'history', { limit: 50 })
    assert.equal(history.body.data.environment.name, '公司')
  })

  test('a remote with its own history is adopted, listed in full, and an archive restore still sees the difference', async () => {
    // Another team repository: the same snapshot rewritten as an unrelated root
    // commit, so nothing it holds is reachable from device B's mirror.
    const other = path.join(lab.root, 'other.git')
    const seed = path.join(lab.root, 'other-seed')
    execFileSync('git', ['init', '--bare', '--initial-branch=main', other], { stdio: 'ignore' })
    execFileSync('git', ['clone', '-q', lab.remote, seed], { stdio: 'ignore' })
    const identity = ['-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid']
    execFileSync('git', ['-C', seed, 'checkout', '-q', '--orphan', 'rewritten'], { stdio: 'ignore' })
    await writeFile(path.join(seed, 'profiles', 'web', 'cordis.patch.yml'), '# a repository with its own history\n', 'utf8')
    execFileSync('git', ['-C', seed, ...identity, 'add', '-A'], { stdio: 'ignore' })
    execFileSync('git', ['-C', seed, ...identity, 'commit', '-q', '-m', 'sync: first'], { stdio: 'ignore' })
    await writeFile(path.join(seed, 'profiles', 'web', 'cordis.patch.yml'), '# a repository with its own history, edited\n', 'utf8')
    execFileSync('git', ['-C', seed, ...identity, 'commit', '-q', '-am', 'sync: second'], { stdio: 'ignore' })
    execFileSync('git', ['-C', seed, 'push', '-q', other, 'rewritten:main'], { stdio: 'ignore' })

    const back = await api(lab.b.port, 'switchEnvironment', { id: 'main' })
    assert.equal(back.body.data.ok, true, JSON.stringify(back.body.data))
    const exported = await api(lab.b.port, 'exportArchive', {})
    assert.equal(exported.body.data.ok, true, JSON.stringify(exported.body.data))
    const before = await readProfile(lab.homeB, 'cordis.patch.yml')

    const saved = await api(lab.b.port, 'saveConfig', { repoUrl: other, branch: 'main' })
    assert.equal(saved.body.data.ok, true, JSON.stringify(saved.body.data))
    const preview = await api(lab.b.port, 'pull', { dryRun: true })
    assert.equal(preview.body.data.ok, true, JSON.stringify(preview.body.data))
    assert.notEqual(preview.body.data.message, 'already up to date', 'a repository that was never merged is not up to date')

    const applied = await api(lab.b.port, 'pull', { confirm: true })
    assert.equal(applied.body.data.ok, true, JSON.stringify(applied.body.data))
    assert.match(await readProfile(lab.homeB, 'cordis.patch.yml'), /edited/, 'the download wrote the other repository\'s configuration')

    const history = await api(lab.b.port, 'history', { limit: 50 })
    assert.equal(history.body.data.versions.length, 2, 'the history lists the versions of the repository now in use')

    const restore = await api(lab.b.port, 'restoreArchive', { id: exported.body.data.id, dryRun: true })
    assert.equal(restore.body.data.ok, true, JSON.stringify(restore.body.data))
    assert.notEqual(restore.body.data.message, 'this device already matches that archive')
    assert.equal(restore.body.data.willWrite.includes('cordis.patch.yml'), true)
    const restored = await api(lab.b.port, 'restoreArchive', { id: exported.body.data.id, confirm: true })
    assert.equal(restored.body.data.ok, true, JSON.stringify(restored.body.data))
    assert.equal(await readProfile(lab.homeB, 'cordis.patch.yml'), before, 'the archive brought the earlier configuration back')
  })
})
