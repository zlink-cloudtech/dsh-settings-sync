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
  const detail = stderr.trim().split('\n').filter(Boolean).slice(-3).join(' / ')
  return `git ${args.join(' ')} exited with ${code}${detail ? `: ${detail}` : ''}`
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
