/** Bare git remotes and out-of-band repository edits used by the sync tests. */
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

/**
 * A bare repository with no commits, the shape of a freshly created remote.
 * @param {string} root
 * @param {string} [name]
 * @param {string} [branch]
 */
export async function makeBareRemote(root, name = 'remote.git', branch = 'main') {
  const remote = path.join(root, name)
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', `--initial-branch=${branch}`, remote], { stdio: 'ignore' })
  return remote
}

/**
 * A remote that already carries one commit but no DSH configuration.
 * @param {string} root
 * @param {string} [name]
 * @param {string} [branch]
 */
export async function makeRemoteWithCommit(root, name = 'unrelated.git', branch = 'main') {
  const remote = path.join(root, name)
  await mkdir(remote, { recursive: true })
  execFileSync('git', ['init', '--bare', `--initial-branch=${branch}`, remote], { stdio: 'ignore' })
  const seed = path.join(root, `${name}-seed`)
  await mkdir(seed, { recursive: true })
  execFileSync('git', ['init', '-q', `--initial-branch=${branch}`, seed], { stdio: 'ignore' })
  execFileSync('git', ['-C', seed, 'commit', '-q', '--allow-empty', '-m', 'Initial commit'], { stdio: 'ignore' })
  execFileSync('git', ['-C', seed, 'push', '-q', remote, branch], { stdio: 'ignore' })
  return remote
}

/** Read one file from a remote branch without checking it out. */
export function remoteShow(remote, ref, rel) {
  return execFileSync('git', ['--git-dir', remote, 'show', `${ref}:${rel}`], { encoding: 'utf8' })
}

/** Branch names a bare remote carries. */
export function remoteHeads(remote) {
  const output = execFileSync('git', ['--git-dir', remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'], {
    encoding: 'utf8',
  })
  return output.split('\n').map((line) => line.trim()).filter(Boolean).sort()
}

/** Whether a bare remote has a branch by this name. */
export function remoteBranchExists(remote, branch) {
  try {
    execFileSync('git', ['--git-dir', remote, 'rev-parse', '--verify', branch], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** The engine's sync worktree for a device. */
export function syncRepoDir(device) {
  return path.join(device.home, 'settings-sync', 'repo')
}

/**
 * Reproduce a repository-side change (another device, or a person editing the
 * remote) by editing the device's sync worktree and pushing it.
 *
 * @param {{ home: string }} device
 * @param {string} rel - repository-relative path, e.g. `profiles/web/pnpm-lock.yaml`.
 * @param {{ branch?: string, message?: string }} [options]
 */
export function dropRemoteFile(device, rel, options = {}) {
  const { branch = 'main', message = 'drop a synced file' } = options
  const repo = syncRepoDir(device)
  execFileSync('git', ['-C', repo, 'rm', '-q', rel])
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', message])
  execFileSync('git', ['-C', repo, 'push', '-q', 'origin', branch])
}
