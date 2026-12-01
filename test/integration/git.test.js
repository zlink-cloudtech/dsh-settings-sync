import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  currentBranch,
  git,
  GitError,
  hasCommit,
  isRepo,
  probeRemote,
} from '../../lib/git.js'
import { cleanupRoot, makeRoot } from '../support/env.js'
import { makeBareRemote, makeRemoteWithCommit } from '../support/remote.js'

/** A work tree initialised in `dir`, committed once when asked. */
async function initRepo(dir, { commit = false } = {}) {
  await mkdir(dir, { recursive: true })
  await git(dir, ['init', '-q', '--initial-branch=main'])
  if (commit) {
    await writeFile(path.join(dir, 'README'), 'x\n', 'utf8')
    await git(dir, ['add', 'README'])
    await git(dir, ['commit', '-q', '--no-verify', '-m', 'initial'])
  }
  return dir
}

test('git resolves stdout and the exit code of a successful invocation', async (t) => {
  const root = await makeRoot('git-version')
  t.after(() => cleanupRoot(root, t))
  const result = await git(root, ['--version'])
  assert.equal(result.code, 0)
  assert.match(result.stdout, /^git version /)
})

test('a failing invocation rejects with the executable, arguments, and stderr', async (t) => {
  const root = await makeRoot('git-failure')
  t.after(() => cleanupRoot(root, t))
  await assert.rejects(git(root, ['rev-parse', '--verify', 'HEAD']), (error) => {
    assert.equal(error instanceof GitError, true)
    assert.equal(error.name, 'GitError')
    assert.deepEqual(error.args, ['rev-parse', '--verify', 'HEAD'])
    assert.equal(error.code, 128)
    assert.match(error.message, /exited with 128/)
    assert.match(error.stderr, /not a git repository/)
    return true
  })
})

test('allowFail turns a non-zero exit into a result instead of a rejection', async (t) => {
  const root = await makeRoot('git-allow-fail')
  t.after(() => cleanupRoot(root, t))
  const result = await git(root, ['rev-parse', '--verify', 'HEAD'], { allowFail: true })
  assert.equal(result.code, 128)
  assert.match(result.stderr, /not a git repository/)
})

test('a hung git process is killed at the timeout', async (t) => {
  const root = await makeRoot('git-timeout')
  t.after(() => cleanupRoot(root, t))
  const bin = path.join(root, 'bin')
  await mkdir(bin, { recursive: true })
  const fake = path.join(bin, 'git')
  // The fake must hang without asking the shell for anything. `git()` replaces
  // PATH with `bin`, so a `#!/bin/sh` + `sleep 30` script cannot find `sleep`
  // and dies with 127 in a few milliseconds (dash), long before the 200ms
  // timeout can fire. The running Node binary is absolute and always present,
  // so the fixture blocks under every `/bin/sh`, including CI containers.
  await writeFile(
    fake,
    `#!/bin/sh\nexec "${process.execPath}" -e 'setInterval(() => {}, 1000)'\n`,
    'utf8',
  )
  await chmod(fake, 0o755)

  await assert.rejects(
    git(root, ['status'], { env: { PATH: bin }, timeoutMs: 200 }),
    (error) => {
      assert.equal(error instanceof GitError, true)
      assert.match(error.message, /timed out after 200ms/)
      return true
    },
  )
})

test('isRepo, hasCommit, and currentBranch describe the work tree', async (t) => {
  const root = await makeRoot('git-state')
  t.after(() => cleanupRoot(root, t))
  const plain = path.join(root, 'plain')
  await mkdir(plain, { recursive: true })
  assert.equal(await isRepo(plain), false)
  assert.equal(await hasCommit(plain), false)

  const repo = await initRepo(path.join(root, 'repo'))
  assert.equal(await isRepo(repo), true)
  assert.equal(await hasCommit(repo), false, 'an unborn branch has no commit')
  assert.equal(await currentBranch(repo), 'main')
  assert.equal(await isRepo(path.join(repo, '.git')), false, 'the git directory itself is not a working tree')

  await writeFile(path.join(repo, 'README'), 'x\n', 'utf8')
  await git(repo, ['add', 'README'])
  await git(repo, ['commit', '-q', '--no-verify', '-m', 'initial'])
  assert.equal(await hasCommit(repo), true)
  assert.equal(await currentBranch(repo), 'main')
})

test('probeRemote distinguishes an empty remote, a populated one, and an unreachable one', async (t) => {
  const root = await makeRoot('git-probe')
  t.after(() => cleanupRoot(root, t))

  const empty = await makeBareRemote(root, 'empty.git')
  const local = await initRepo(path.join(root, 'local'))
  await git(local, ['remote', 'add', 'origin', empty])
  const emptyProbe = await probeRemote(local)
  assert.equal(emptyProbe.reachable, true, 'an existing bare repository answers')
  assert.deepEqual(emptyProbe.heads, [])

  const populated = await makeRemoteWithCommit(root, 'populated.git', 'main')
  await git(local, ['remote', 'set-url', 'origin', populated])
  const populatedProbe = await probeRemote(local)
  assert.equal(populatedProbe.reachable, true)
  assert.deepEqual(populatedProbe.heads, ['main'])

  const missing = path.join(root, 'missing.git')
  await git(local, ['remote', 'set-url', 'origin', missing])
  const missingProbe = await probeRemote(local)
  assert.equal(missingProbe.reachable, false)
  assert.match(missingProbe.stderr, /does not appear to be a git repository/)
})

test('a commit can be created without the developer global configuration', async (t) => {
  const root = await makeRoot('git-identity')
  t.after(() => cleanupRoot(root, t))
  const repo = await initRepo(path.join(root, 'repo'), { commit: true })
  const identity = await git(repo, ['log', '-1', '--format=%an <%ae>'])
  assert.equal(identity.stdout.trim(), 'dsh-settings-sync test <test@example.invalid>')
  // Keeps the child_process import honest: the fixture above must be real git.
  assert.match(execFileSync('git', ['--version'], { encoding: 'utf8' }), /git version/)
})
