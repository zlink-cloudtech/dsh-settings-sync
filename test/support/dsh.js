/**
 * Real-DSH process helpers for the end-to-end layer.
 *
 * Every command carries an explicit `DSH_HOME` under a test-owned directory, so
 * the user's `~/.dsh` is never read or written. Instances are tracked and
 * killed on exit unless `DSH_E2E_KEEP=1` asked to leave them for GUI checks.
 */
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, openSync, readFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import { assertTempPath } from './paths.js'
import { waitFor } from './wait.js'

const children = new Set()

/**
 * Authentication cookie per instance port.
 *
 * The Web host answers its first request with a token in the URL and trades it
 * for a session cookie; every later request on that port must present it.
 */
const cookies = new Map()

/** Environment for one isolated instance: only its own home is inherited state. */
function labEnv(home) {
  const env = {
    ...process.env,
    DSH_HOME: home,
    // Keep every pnpm run inside the test-owned home: the bundle install and
    // the profile install a download triggers must not share a user store.
    npm_config_store_dir: path.join(home, 'pnpm-store'),
  }
  // A profile-launched agent shell exports these; they would point a test
  // instance at the user's real profile, or at another DSH installation than
  // the one `dshBin()` starts.
  delete env.DSH_PROFILE_DIR
  delete env.DSH_PROFILE
  delete env.DSH_INSTALL_DIR
  delete env.DSH_NODE_EXECUTABLE
  return env
}

/** Configured DSH executable, defaulting to `dsh` on PATH. */
export function dshBin() {
  return process.env.DSH_BIN || 'dsh'
}

/** Version of the available DSH, or undefined when `dsh` cannot run. */
export function findDsh() {
  try {
    return execFileSync(dshBin(), ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
    }).trim()
  } catch {
    return undefined
  }
}

/** A currently free loopback port, avoiding fixed-port collisions. */
export async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** POST one method to a running instance's plugin route. */
export async function api(port, method, params = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/settings-sync/api`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookies.has(port) ? { cookie: cookies.get(port) } : {}),
    },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  let body
  try {
    body = text ? JSON.parse(text) : undefined
  } catch {
    body = text
  }
  return { status: response.status, body }
}

/** Wait until an instance answers the plugin route. */
export async function waitForRoute(port, timeoutMs = 60_000) {
  return await waitFor(async () => {
    try {
      const result = await api(port, 'status')
      return result.status === 200 ? result : false
    } catch {
      return false
    }
  }, { timeoutMs, intervalMs: 250, label: `the settings-sync route on :${port}` })
}

/**
 * Trade the token printed at boot for the session cookie the host expects.
 *
 * Older hosts accept the token directly and answer without a cookie; the
 * lookup then yields undefined and requests go out unauthenticated as before.
 *
 * @param {string} url - the landing URL printed by the instance.
 * @returns {Promise<string | undefined>} a `name=value` cookie header value.
 */
async function sessionCookie(url) {
  try {
    const response = await fetch(url, { redirect: 'manual' })
    const header = response.headers.get('set-cookie')
    if (!header) return undefined
    return header.split(';')[0]
  } catch {
    return undefined
  }
}

/** Wait until the instance prints its landing URL, then return it. */
async function landingUrl(logPath, port, timeoutMs = 60_000) {
  const pattern = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=\\S+`)
  return await waitFor(() => {
    const match = logTail(logPath, 200).match(pattern)
    return match ? match[0] : false
  }, { timeoutMs, intervalMs: 250, label: `the landing URL on :${port}` })
}

/** Last lines of a captured instance log, for failure messages. */
export function logTail(logPath, lines = 40) {
  try {
    const text = readFileSync(logPath, 'utf8')
    return text.split('\n').slice(-lines).join('\n')
  } catch {
    return '(no instance log)'
  }
}

/**
 * Install this checkout into a profile as a linked bundle.
 * @param {string} home
 * @param {string} repoPath
 * @param {string} [profile]
 */
export function installBundle(home, repoPath, profile = 'web') {
  assertTempPath(home)
  try {
    execFileSync(dshBin(), ['plugin', '--profile', profile, 'add', `link:${repoPath}`], {
      env: labEnv(home),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 180_000,
    })
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message).trim().slice(-4000)
    throw new Error(`dsh plugin add failed (DSH_HOME=${home}):\n${detail}`, { cause: error })
  }
}

/**
 * Boot one isolated DSH Web instance and wait for the plugin route.
 *
 * The log file descriptor is passed directly to the child, so the instance
 * keeps logging even when the keep mode leaves it running after this process
 * exits.
 *
 * @param {{ home: string, port: number, logPath: string, profile?: string }} options
 */
export async function bootHost({ home, port, logPath, profile = 'web' }) {
  assertTempPath(home)
  const fd = openSync(logPath, 'a')
  const child = spawn(dshBin(), ['--profile', profile, '--no-open', '--port', String(port)], {
    env: labEnv(home),
    stdio: ['ignore', fd, fd],
    // Detached + unref: a keep-mode instance must outlive the test runner, and
    // a normal run must not keep this process alive while the instance runs.
    detached: true,
  })
  closeSync(fd)
  child.unref()
  children.add(child)
  child.once('exit', () => children.delete(child))

  try {
    const url = await landingUrl(logPath, port)
    const cookie = await sessionCookie(url)
    if (cookie) cookies.set(port, cookie)
    await waitForRoute(port)
  } catch (error) {
    killGroup(child, 'SIGKILL')
    throw new Error(`${error.message}\n--- ${logPath} ---\n${logTail(logPath)}`, { cause: error })
  }

  return { child, home, port, logPath, url: `http://127.0.0.1:${port}/` }
}

/** Stop one instance; keep it running when the caller asks for GUI checks. */
export async function stopHost(host, options = {}) {
  if (!host?.child) return
  const { child } = host
  if (child.exitCode !== null || child.signalCode !== null) return
  if (options.keep === true) return
  // The handle was unref'd so keep mode can exit; bring it back while waiting.
  child.ref?.()
  killGroup(child, 'SIGTERM')
  const exited = await Promise.race([
    once(child, 'exit').then(() => true, () => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 5000)),
  ])
  if (!exited) killGroup(child, 'SIGKILL')
  children.delete(child)
}

/** Signal the instance's whole process group, falling back to the process. */
function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // The process is already gone.
    }
  }
}

/** Print the composed profile of an isolated home (used to prove a download took effect). */
export function dumpConfig(home, profile = 'web') {
  assertTempPath(home)
  return execFileSync(dshBin(), ['--profile', profile, '--dump-config'], {
    env: labEnv(home),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  })
}

/** The authenticated URL a booted instance printed, for keep-mode GUI checks. */
export function bootUrl(logPath) {
  try {
    const match = readFileSync(logPath, 'utf8').match(/https?:\/\/[^\s]*\?token=[A-Za-z0-9_-]+/)
    return match?.[0]
  } catch {
    return undefined
  }
}

// A crashed assertion in a test file still has to stop the instances it booted.
process.once('exit', () => {
  if (process.env.DSH_E2E_KEEP === '1') return
  for (const child of children) killGroup(child, 'SIGKILL')
})
