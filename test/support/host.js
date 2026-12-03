/**
 * A stand-in for the Harness context plus a direct route caller.
 *
 * The Host half only uses a few context members (profile facts, logger,
 * effect, inject, webServer), so the tests can exercise the real `apply()`
 * without booting DSH. Requests are fed to the registered handler exactly as
 * the web server would feed them, which keeps the route contract honest.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { apply } from '../../index.js'
import { exists } from './paths.js'
import { waitFor } from './wait.js'

export const DEFAULT_ORIGIN = 'http://127.0.0.1:3080'
const API_PATH = '/settings-sync/api'

/**
 * Build a fake context for one profile.
 *
 * @param {{ home: string, dir: string, name?: string }} profile
 * @param {{ origin?: string, packageManager?: { command: string, args: string[], env?: Record<string, string> },
 *   installAnchor?: string }} [options]
 */
export function fakeContext(profile, options = {}) {
  const origin = options.origin ?? DEFAULT_ORIGIN
  const originUrl = new URL(origin)
  /** @type {Map<string, { path: string, handler: Function }>} */
  const routes = new Map()
  /** @type {Array<() => unknown>} */
  const disposers = []
  const logs = { info: [], warn: [], debug: [], error: [] }
  const logger = {}
  for (const level of Object.keys(logs)) logger[level] = (message) => logs[level].push(String(message))

  const context = {
    profileContext: {
      home: profile.home,
      dir: profile.dir,
      name: profile.name ?? 'web',
      ...(options.packageManager ? { packageManager: options.packageManager } : {}),
      ...(options.installAnchor ? { installAnchor: options.installAnchor } : {}),
    },
    logger,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(_deps, callback) {
      callback(context)
      return () => undefined
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
      getOrigin() {
        return origin
      },
    },
  }

  return {
    ctx: context,
    routes,
    logs,
    origin,
    host: originUrl.host,
    dispose: () => disposers.forEach((fn) => fn()),
  }
}

/**
 * Apply the Host plugin to a fresh fake context and wait for its bootstrap.
 *
 * `apply()` starts the bootstrap on a serial queue; waiting for the directory
 * it creates (and, when seeded, the configuration it writes) is enough to keep
 * the first request from racing it.
 *
 * @param {{ home: string, dir: string, name?: string }} profile
 * @param {Record<string, unknown>} [rowConfig]
 * @param {{ origin?: string, packageManager?: object, installAnchor?: string }} [options]
 */
export async function startPlugin(profile, rowConfig = {}, options = {}) {
  const harness = fakeContext(profile, options)
  apply(harness.ctx, rowConfig)
  await waitFor(() => exists(path.join(profile.home, 'settings-sync')), {
    label: 'the plugin bootstrap to create its state directory',
  })
  if (rowConfig?.repoUrl) {
    await waitFor(async () => {
      try {
        const state = JSON.parse(await readFile(path.join(profile.home, 'settings-sync', 'state.json'), 'utf8'))
        return state.config?.repoUrl === rowConfig.repoUrl
      } catch {
        return false
      }
    }, { label: 'the row configuration to be persisted' })
    await waitFor(() => exists(path.join(profile.home, 'settings-sync', 'repo', '.git')), {
      label: 'the sync worktree to be initialised',
    })
  }
  return harness
}

/**
 * POST one `{ method, params }` body to the plugin route.
 * @param {ReturnType<typeof fakeContext>} harness
 * @param {string} method
 * @param {Record<string, unknown>} [params]
 * @param {Record<string, string | undefined>} [headers]
 */
export async function call(harness, method, params = {}, headers = {}) {
  return await callRaw(harness, { body: { method, params }, headers })
}

/**
 * Send one raw request to the plugin route.
 *
 * @param {ReturnType<typeof fakeContext>} harness
 * @param {{
 *   method?: string,
 *   body?: unknown,
 *   rawBody?: string,
 *   headers?: Record<string, string | undefined>,
 * }} [options] - `rawBody` overrides `body`, for malformed or oversized input.
 */
export async function callRaw(harness, options = {}) {
  const { method = 'POST', body, rawBody, headers = {} } = options
  const route = harness.routes.get(API_PATH)
  assert.ok(route, 'the plugin registered its API route')

  const merged = { host: harness.host, origin: harness.origin }
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) delete merged[key]
    else merged[key] = value
  }

  const payload = rawBody !== undefined ? rawBody : body === undefined ? '' : JSON.stringify(body)
  const request = {
    method,
    headers: merged,
    async *[Symbol.asyncIterator]() {
      if (payload) yield Buffer.from(payload)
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
    headers: undefined,
    writeHead(status, responseHeaders) {
      this.statusCode = status
      this.headers = responseHeaders
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      this.writableEnded = true
      ended()
    },
  }

  route.handler(request, response)
  await done

  const text = Buffer.concat(chunks).toString('utf8')
  let parsed
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  return { status: response.statusCode, headers: response.headers, body: parsed }
}

/**
 * Wait until a logger call matches.
 * @param {ReturnType<typeof fakeContext>} harness
 * @param {'info' | 'warn' | 'debug' | 'error'} level
 * @param {RegExp} pattern
 * @param {{ timeoutMs?: number, label?: string }} [options]
 */
export async function waitForLog(harness, level, pattern, options = {}) {
  return await waitFor(() => harness.logs[level].find((line) => pattern.test(line)), {
    label: options.label ?? `a ${level} log matching ${pattern}`,
    ...options,
  })
}
