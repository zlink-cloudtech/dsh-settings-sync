/**
 * Thin promise wrapper around the system `git` executable.
 *
 * The plugin deliberately shells out to git instead of embedding an
 * implementation: credentials (SSH agent, credential helper, osxkeychain) and
 * repository semantics stay the user's own. The environment is hardened so a
 * Host process can never block on an interactive credential prompt.
 */
import { spawn } from 'node:child_process'

/** One failed git invocation, carrying enough context to be shown in the UI. */
export class GitError extends Error {
  constructor(message, details) {
    super(message)
    this.name = 'GitError'
    Object.assign(this, details)
  }
}

/**
 * Run git and resolve its output.
 *
 * @param {string} cwd - repository or working directory.
 * @param {readonly string[]} args - git arguments, never shell-interpolated.
 * @param {{ allowFail?: boolean, input?: string, env?: Record<string, string>, timeoutMs?: number }} [options]
 *   `allowFail` resolves non-zero exits instead of rejecting; `input` is written
 *   to stdin (used for `hash-object --stdin` style calls).
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export function git(cwd, args, options = {}) {
  const { allowFail = false, input, env = {}, timeoutMs = 120_000 } = options
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn('git', args, {
        cwd,
        env: {
          ...process.env,
          // Never let a missing credential turn into a hung Host process.
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: 'echo',
          GIT_OPTIONAL_LOCKS: '0',
          LC_ALL: 'C',
          ...env,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new GitError(`git ${args[0] ?? ''} could not start: ${error.message}`, { args, cause: error }))
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new GitError(`git ${args[0]} timed out after ${timeoutMs}ms`, { args, stdout, stderr, code: -1 }))
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => { stdout += chunk })
    child.stderr?.on('data', (chunk) => { stderr += chunk })

    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new GitError(`git ${args[0]} failed to start: ${error.message}`, { args, cause: error }))
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0 || allowFail) {
        resolve({ code: code ?? 0, stdout, stderr })
        return
      }
      reject(new GitError(describeFailure(args, stderr, code), { args, stdout, stderr, code }))
    })

    if (input !== undefined) child.stdin?.end(input)
    else child.stdin?.end()
  })
}

/**
 * @param {readonly string[]} args
 * @param {string} stderr
 * @param {number | null} code
 * @returns {string}
 */
function describeFailure(args, stderr, code) {
  const detail = failureLine(stderr, '')
  return `git ${args.join(' ')} exited with ${code}${detail ? `: ${detail}` : ''}`
}

/**
 * The line of a failed invocation a person should read.
 *
 * Git puts the useful sentence in different places depending on the transport:
 * a rejected push leads with `To <url>`, a fetch failure with `fatal: ...`, and
 * a server-side refusal with `remote: error: ...`. Ranking the lines beats
 * taking the first or the last one, which is how `push failed: To /path` used to
 * end up in the page.
 *
 * @param {string} stderr
 * @param {string} [fallback]
 * @returns {string}
 */
export function failureLine(stderr, fallback = 'git failed') {
  const lines = String(stderr ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^hint:/i.test(line))
    .filter((line) => !/^\(?everything up-to-date\)?$/i.test(line))
    // `To <url>` names the destination, never the reason.
    .filter((line) => !/^To\s/i.test(line))
  const ranked =
    lines.find((line) => /^remote:\s*(error|fatal)/i.test(line)) ??
    // `! [rejected] ... (fetch first)` names the ref and the reason, which is
    // more useful than the `error: failed to push some refs` summary under it.
    lines.find((line) => /^!\s*\[rejected\]/i.test(line)) ??
    lines.find((line) => /^(error|fatal):/i.test(line)) ??
    lines.find((line) => /^remote:/i.test(line)) ??
    lines[lines.length - 1]
  return ranked ?? fallback
}

/**
 * The branches a remote carries, asked directly instead of inferred from a
 * failure.
 *
 * An upload may only create what is missing, and the two empty shapes look
 * identical from a `fetch` exit code: a repository with no commits at all, and
 * a repository that exists but has no branch by this name. Git's message for
 * both is transport-specific (`couldn't find remote ref`, `Remote branch ... not
 * found`, a 404 from a hosting provider), so the branch list is read from the
 * remote itself and the wording stops mattering.
 *
 * @param {string} dir - worktree that has the `origin` remote.
 * @returns {Promise<{ reachable: boolean, heads: string[], code: number, stderr: string }>}
 *   `reachable` is false when the remote did not answer at all, which is a
 *   different situation from answering with nothing.
 */
export async function probeRemote(dir) {
  const heads = await git(dir, ['ls-remote', '--heads', 'origin'], { allowFail: true })
  const branches = heads.code === 0
    ? heads.stdout
        .split('\n')
        .map((line) => (line.split('\t')[1] ?? '').trim())
        .filter((ref) => ref.startsWith('refs/heads/'))
        .map((ref) => ref.slice('refs/heads/'.length))
    : []
  return {
    reachable: heads.code === 0,
    heads: branches,
    code: heads.code,
    stderr: failureLine(heads.stderr, ''),
  }
}

/** Whether the directory is inside a git work tree. */
export async function isRepo(dir) {
  try {
    const { stdout } = await git(dir, ['rev-parse', '--is-inside-work-tree'])
    return stdout.trim() === 'true'
  } catch {
    return false
  }
}

/** Whether HEAD resolves to a commit. */
export async function hasCommit(dir) {
  const { code } = await git(dir, ['rev-parse', '--verify', 'HEAD'], { allowFail: true })
  return code === 0
}

/** Current branch name, or `undefined` for a detached/unborn HEAD. */
export async function currentBranch(dir) {
  const { code, stdout } = await git(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true })
  return code === 0 ? stdout.trim() : undefined
}
