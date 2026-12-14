/**
 * Git transport: the remote conversation when a snapshot lives on a branch.
 *
 * Snapshot semantics (what a snapshot contains, how it merges, anchors, the
 * rollback stack) stay in the engine. This module only answers where the channel
 * is: fetch it, publish it, list it, delete it, and describe how far this device
 * is from it.
 */
import { failureLine, git, probeRemote } from '../git.js'

/** @param {{ repoUrl?: string }} config @returns {string} */
export function describe(config) {
  return String(config.repoUrl ?? '').trim()
}

/** @param {{ repoUrl?: string }} config */
export function configured(config) {
  return String(config.repoUrl ?? '').trim() !== ''
}

/**
 * Fetch one channel and classify the two empty shapes apart.
 *
 * A remote that does not carry this branch yet is not a failure: it is the
 * normal state of a repository that was just created, and the upload that
 * follows seeds it. Which of the two it is gets asked of the remote, never
 * guessed from the wording of a fetch failure.
 *
 * @param {string} repoDir
 * @param {string} branch
 * @returns {Promise<{ ok: boolean, reachable: boolean, branchMissing: boolean, remoteEmpty: boolean, heads: string[], stderr: string, detail?: string }>}
 */
export async function fetchBranch(repoDir, branch) {
  const fetched = await git(repoDir, ['fetch', '--quiet', 'origin', branch], { allowFail: true })
  if (fetched.code === 0) {
    return { ok: true, reachable: true, branchMissing: false, remoteEmpty: false, heads: [], stderr: '' }
  }
  const probe = await probeRemote(repoDir)
  if (probe.reachable && !probe.heads.includes(branch)) {
    return {
      ok: false,
      reachable: true,
      branchMissing: true,
      remoteEmpty: probe.heads.length === 0,
      heads: probe.heads,
      stderr: fetched.stderr,
    }
  }
  const detail = probe.reachable
    ? failureLine(fetched.stderr, 'fetch failed')
    : `cannot reach the remote: ${probe.stderr || failureLine(fetched.stderr, 'fetch failed')}`
  return {
    ok: false,
    reachable: probe.reachable,
    branchMissing: false,
    remoteEmpty: false,
    heads: probe.heads,
    stderr: fetched.stderr || probe.stderr,
    detail,
  }
}

/**
 * Push this device's snapshot to the channel, creating it when needed.
 *
 * @param {string} repoDir
 * @param {string} branch
 * @param {{ creating?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, error?: string, retryable?: boolean }>}
 */
export async function pushBranch(repoDir, branch, options = {}) {
  const args = ['push', '--quiet']
  if (options.creating === true) args.push('--set-upstream')
  args.push('origin', `HEAD:${branch}`)
  const attempt = await git(repoDir, args, { allowFail: true })
  if (attempt.code === 0) return { ok: true }
  return {
    ok: false,
    error: failureLine(attempt.stderr, 'push rejected'),
    // Someone else pushed between our fetch and our push: the caller reconciles
    // and retries once.
    retryable: /non-fast-forward|fetch first|\[rejected\]|remote contains work|fetch the first/i.test(attempt.stderr),
  }
}

/**
 * The branches a remote carries, asked directly instead of inferred.
 *
 * @param {string} repoDir
 * @returns {Promise<{ reachable: boolean, heads: string[], detail: string }>}
 */
export async function listBranches(repoDir) {
  const probe = await probeRemote(repoDir)
  return { reachable: probe.reachable, heads: probe.heads, detail: probe.stderr }
}

/**
 * Bring every remote branch into `refs/remotes/origin/*`, which is what discovery
 * reads.
 *
 * @param {string} repoDir
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function fetchAllBranches(repoDir) {
  const fetched = await git(
    repoDir,
    ['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/*:refs/remotes/origin/*'],
    { allowFail: true },
  )
  if (fetched.code === 0) return { ok: true }
  return { ok: false, error: failureLine(fetched.stderr, 'fetch failed') }
}

/**
 * @param {string} repoDir
 * @param {string} name
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function deleteBranch(repoDir, name) {
  const attempt = await git(repoDir, ['push', '--quiet', 'origin', '--delete', name], { allowFail: true })
  if (attempt.code === 0) return { ok: true }
  return { ok: false, error: failureLine(attempt.stderr, 'delete rejected') }
}

/**
 * Commits this device is ahead of, and behind, the remote channel.
 *
 * @param {string} repoDir
 * @param {string} branch
 * @returns {Promise<{ ahead: number, behind: number }>}
 */
export async function counts(repoDir, branch) {
  const result = await git(repoDir, ['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`], { allowFail: true })
  if (result.code !== 0) return { ahead: 0, behind: 0 }
  const [local, foreign] = result.stdout.trim().split(/\s+/).map(Number)
  return {
    ahead: Number.isFinite(local) ? local : 0,
    behind: Number.isFinite(foreign) ? foreign : 0,
  }
}

/**
 * The newest local commit as a short hash and a subject.
 *
 * @param {string} repoDir
 * @returns {Promise<{ short: string, subject: string } | undefined>}
 */
export async function latestCommit(repoDir) {
  const result = await git(repoDir, ['log', '-1', '--format=%h%x00%s'], { allowFail: true })
  if (result.code !== 0) return undefined
  const [short, subject] = result.stdout.trim().split('\u0000')
  return short === undefined ? undefined : { short, subject: subject ?? '' }
}
