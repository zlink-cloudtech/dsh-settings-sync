/**
 * The WebDAV transport: the HTTP half of the WebDAV backend.
 *
 * A channel is read and written as a whole snapshot. `index.json` is the commit
 * point: content is uploaded first, the index last, so another device never
 * reads a half-written snapshot. There is no server-side history and no
 * ahead/behind: the local mirror remains a git repository and keeps that.
 *
 * `node:http` / `node:https` are used directly rather than `fetch` because the
 * transport needs an explicit timeout, HTTP Basic credentials, the PROPFIND and
 * MKCOL methods, and control over which requests may follow a redirect.
 */
import http from 'node:http'
import https from 'node:https'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { BackendError, redactSecrets, sanitizeUrl } from './index.js'
import {
  buildIndex,
  channelUrl,
  credentialsHeader,
  httpErrorFrom,
  indexName,
  parseMultistatus,
  planDownload,
  planUpload,
  walkMirror,
} from './webdav-tree.js'

/** Per-request timeout: long enough for a slow share, short enough to report. */
const DEFAULT_TIMEOUT_MS = 20_000

/** How many same-origin redirects a read may follow. */
const MAX_REDIRECTS = 3

/** How many collection levels below the base are searched for channels. */
const CHANNEL_DEPTH = 3

/** The snapshot manifest, next to the index. */
const MANIFEST_FILE = 'manifest.json'

/** Statuses that mean the write happened. */
const SUCCESS_STATUSES = new Set([200, 201, 202, 204])

/** @param {unknown} status @returns {boolean} */
function isSuccess(status) {
  return SUCCESS_STATUSES.has(Number(status))
}

/** @param {unknown} value @returns {string} */
function normalizeBranch(value) {
  return String(value ?? '').replace(/^\/+|\/+$/g, '')
}

/**
 * A URL as a person may read it: no userinfo, no credential-shaped text.
 *
 * @param {unknown} url
 * @returns {string}
 */
function safeUrl(url) {
  return redactSecrets(sanitizeUrl(url))
}

/**
 * Normalise one connection object, rejecting what cannot be used.
 *
 * @param {{ url?: string, username?: string, password?: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @returns {{ url: string, branch: string, username: string, password: string, profile: string, timeoutMs: number }}
 * @throws {BackendError} `not-configured` for an empty address, `unsupported` for a non-HTTP one
 */
function connectionFacts(connection) {
  const url = sanitizeUrl(connection?.url ?? '')
  if (url === '') {
    throw new BackendError('no WebDAV address is configured', { blocked: 'not-configured' })
  }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new BackendError(`"${url}" is not a usable WebDAV address`, { blocked: 'unsupported' })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BackendError('the WebDAV address must use http:// or https://', { blocked: 'unsupported' })
  }
  const timeout = Number(connection?.timeoutMs)
  return {
    url,
    branch: normalizeBranch(connection?.branch),
    username: String(connection?.username ?? ''),
    password: String(connection?.password ?? ''),
    profile: String(connection?.profile ?? ''),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
  }
}

/**
 * One failed request that never reached the server.
 *
 * @param {string} method @param {string} url @param {unknown} error
 * @returns {BackendError}
 */
function unreachableError(method, url, error) {
  const detail = redactSecrets(String(error?.code ?? error?.message ?? 'network error'))
  return new BackendError(
    `WebDAV ${method} ${safeUrl(url)} could not be reached: ${detail}`,
    { blocked: 'unreachable', cause: error },
  )
}

/**
 * A request that answered with a status this transport will not handle.
 *
 * @param {{ status: number }} response @param {string} method @param {string} url
 * @returns {BackendError}
 */
function statusError(response, method, url) {
  const failure = httpErrorFrom({ status: response.status, method, url })
  return new BackendError(failure.message, { blocked: failure.blocked, status: response.status })
}

/**
 * Where a read should go next, or `undefined` when the response is final.
 *
 * Writes never follow a redirect: a server that answers a PUT with 301 is not
 * telling us to write somewhere else, it is answering a URL it does not own.
 *
 * @param {{ method: string, url: string, redirects?: number }} options
 * @param {{ status: number, headers: Record<string, string | string[] | undefined> }} response
 * @returns {string | undefined}
 */
function redirectTarget(options, response) {
  if (options.method !== 'GET' && options.method !== 'PROPFIND') return undefined
  if (![301, 302, 307, 308].includes(Number(response.status))) return undefined
  if ((options.redirects ?? 0) >= MAX_REDIRECTS) return undefined
  const location = response.headers.location
  if (typeof location !== 'string' || location === '') return undefined
  let current
  let next
  try {
    current = new URL(options.url)
    next = new URL(location, current)
  } catch {
    return undefined
  }
  if (next.protocol !== current.protocol || next.host !== current.host) return undefined
  return next.toString()
}

/**
 * Send one HTTP request and resolve its raw response.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {{ method: string, url: string, headers?: Record<string, string>, body?: Buffer, redirects?: number }} options
 * @returns {Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: Buffer }>}
 */
function send(facts, options) {
  return new Promise((resolve, reject) => {
    let target
    try {
      target = new URL(options.url)
    } catch {
      reject(new BackendError(`"${safeUrl(options.url)}" is not a usable URL`, { blocked: 'unsupported' }))
      return
    }
    const transport = target.protocol === 'https:' ? https : http
    const headers = { ...(options.headers ?? {}) }
    const authorization = credentialsHeader(facts.username, facts.password)
    if (authorization !== undefined) headers.Authorization = authorization
    const payload = options.body
    if (payload !== undefined) headers['Content-Length'] = String(payload.length)
    let settled = false
    let timer
    let request
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      fn(value)
    }
    timer = setTimeout(() => {
      request?.destroy()
      settle(
        reject,
        new BackendError(
          `WebDAV ${options.method} ${safeUrl(options.url)} did not answer within ${facts.timeoutMs}ms`,
          { blocked: 'unreachable' },
        ),
      )
    }, facts.timeoutMs)
    timer.unref?.()
    request = transport.request(target, { method: options.method, headers }, (response) => {
      const chunks = []
      response.on('data', (chunk) => { chunks.push(chunk) })
      response.on('error', (error) => settle(reject, unreachableError(options.method, options.url, error)))
      response.on('end', () => {
        const result = {
          status: Number(response.statusCode ?? 0),
          headers: response.headers,
          body: Buffer.concat(chunks),
        }
        const location = redirectTarget(options, result)
        if (location !== undefined) {
          settle(resolve, send(facts, { ...options, url: location, redirects: (options.redirects ?? 0) + 1 }))
          return
        }
        settle(resolve, result)
      })
    })
    request.on('error', (error) => settle(reject, unreachableError(options.method, options.url, error)))
    if (payload !== undefined) request.write(payload)
    request.end()
  })
}

/**
 * Read one JSON document, `undefined` when it is not there.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} url @param {string} label
 * @returns {Promise<any | undefined>}
 */
async function readJson(facts, url, label) {
  const response = await send(facts, { method: 'GET', url })
  if (response.status === 404) return undefined
  if (response.status !== 200) throw statusError(response, 'GET', url)
  try {
    return JSON.parse(response.body.toString('utf8'))
  } catch {
    throw new BackendError(
      `WebDAV GET ${safeUrl(url)} returned ${label} that is not JSON`,
      { blocked: 'corrupt', status: 200 },
    )
  }
}

/** @param {string} channel @returns {string} */
function indexUrl(channel) {
  return `${channel}/${indexName}`
}

/**
 * Read the remote index of one channel.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} channel
 * @returns {Promise<Record<string, any> | undefined>}
 */
async function readIndex(facts, channel) {
  return readJson(facts, indexUrl(channel), 'an index.json')
}

/**
 * Read the manifest next to the index, `undefined` when it is not there.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} channel
 * @returns {Promise<Record<string, any> | undefined>}
 */
async function fetchManifest(facts, channel) {
  const url = `${channel}/${MANIFEST_FILE}`
  const response = await send(facts, { method: 'GET', url })
  if (response.status === 404) return undefined
  if (response.status !== 200) throw statusError(response, 'GET', url)
  try {
    return JSON.parse(response.body.toString('utf8'))
  } catch {
    throw new BackendError(
      `WebDAV GET ${safeUrl(url)} returned a manifest.json that is not JSON`,
      { blocked: 'corrupt', status: 200 },
    )
  }
}

/** @param {string} url @returns {string} */
function withSlash(url) {
  return url.endsWith('/') ? url : `${url}/`
}

/**
 * The decoded path of a URL: paths are compared decoded so a name with a space
 * or a CJK character can be read back into the href a server returned.
 *
 * @param {string} href @param {string} [base]
 * @returns {string}
 */
function decodedPath(href, base) {
  try {
    const parsed = base === undefined ? new URL(href) : new URL(href, base)
    return decodeURIComponent(parsed.pathname)
  } catch {
    return ''
  }
}

/**
 * Whether a collection answers PROPFIND.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} url
 * @returns {Promise<boolean>}
 */
async function collectionExists(facts, url) {
  const directory = withSlash(url)
  const response = await send(facts, { method: 'PROPFIND', url: directory, headers: { Depth: '0' } })
  if (response.status === 207 || response.status === 200) return true
  if (response.status === 404 || response.status === 409) return false
  throw statusError(response, 'PROPFIND', directory)
}

/**
 * The immediate child collections of one collection.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} url
 * @returns {Promise<Array<{ name: string, url: string, isCollection: boolean }>>}
 */
async function listChildren(facts, url) {
  const directory = withSlash(url)
  const response = await send(facts, { method: 'PROPFIND', url: directory, headers: { Depth: '1' } })
  if (response.status === 404) return []
  if (response.status !== 207) throw statusError(response, 'PROPFIND', directory)
  const { hrefs } = parseMultistatus(response.body.toString('utf8'))
  const directoryPath = decodedPath(directory)
  /** @type {Array<{ name: string, url: string, isCollection: boolean }>} */
  const children = []
  for (const entry of hrefs) {
    const pathname = decodedPath(entry.href, directory)
    if (pathname === '' || !pathname.startsWith(directoryPath)) continue
    const remainder = pathname.slice(directoryPath.length).replace(/\/+$/, '')
    if (remainder === '' || remainder.includes('/')) continue
    children.push({
      name: remainder,
      url: new URL(encodeURIComponent(remainder), directory).toString(),
      isCollection: entry.isCollection,
    })
  }
  return children
}

/**
 * Whether the base collection and the target channel exist.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} channel
 * @returns {Promise<{ baseExists: boolean, channelExists: boolean, targetMissing: boolean }>}
 */
async function probeChannel(facts, channel) {
  const baseExists = await collectionExists(facts, facts.url)
  const channelExists = baseExists ? await collectionExists(facts, channel) : false
  return { baseExists, channelExists, targetMissing: !baseExists || !channelExists }
}

/**
 * What a remote channel currently holds, without writing anything.
 *
 * A channel that does not exist yet is not an error: `targetMissing` says so and
 * the upload that follows creates it.
 *
 * @param {{ url: string, username: string, password: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @returns {Promise<{ reachable: true, targetMissing: boolean, snapshot: boolean, index: Record<string, any> | undefined }>}
 */
export async function probe(connection) {
  const facts = connectionFacts(connection)
  const channel = channelUrl(facts.url, facts.branch)
  const index = await readIndex(facts, channel)
  if (index !== undefined) {
    return { reachable: true, targetMissing: false, snapshot: true, index }
  }
  const state = await probeChannel(facts, channel)
  return { reachable: true, targetMissing: state.targetMissing, snapshot: false, index: undefined }
}

/**
 * Adopt the remote snapshot into the local mirror.
 *
 * The mirror is made to match the snapshot for the paths the snapshot owns; a
 * file outside that namespace is left alone. Every write goes through a
 * temporary file and a rename, so an interrupted download never leaves half a
 * file behind.
 *
 * @param {{ url: string, username: string, password: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @param {{ mirrorDir: string }} options
 * @returns {Promise<{ reachable: true, targetMissing: boolean, remoteEmpty: boolean, snapshot: boolean, adopted: string[], removed: string[], notes: string[], index: Record<string, any> | undefined, profileMismatch?: string }>}
 */
export async function fetchSnapshot(connection, options = {}) {
  const facts = connectionFacts(connection)
  const mirrorDir = String(options.mirrorDir ?? '')
  if (mirrorDir === '') {
    throw new BackendError('a download needs a mirror directory', { blocked: 'unsupported' })
  }
  const channel = channelUrl(facts.url, facts.branch)
  const index = await readIndex(facts, channel)
  if (index === undefined) {
    const state = await probeChannel(facts, channel)
    const remoteEmpty = !state.baseExists || (await listChildren(facts, facts.url)).length === 0
    return {
      reachable: true,
      targetMissing: state.targetMissing,
      remoteEmpty,
      snapshot: false,
      adopted: [],
      removed: [],
      notes: ['the remote has no snapshot for this channel'],
      index: undefined,
    }
  }
  const listed = hasFile(index, MANIFEST_FILE)
  if (listed) {
    const manifest = await fetchManifest(facts, channel)
    if (manifest === undefined) {
      throw new BackendError(
        `the remote index lists ${MANIFEST_FILE} but the file is missing`,
        { blocked: 'corrupt', status: 404 },
      )
    }
    if (typeof manifest.profile === 'string' && manifest.profile !== facts.profile) {
      return {
        reachable: true,
        targetMissing: false,
        remoteEmpty: false,
        snapshot: true,
        adopted: [],
        removed: [],
        notes: [],
        index,
        profileMismatch: manifest.profile,
      }
    }
  }
  const local = await walkMirror(mirrorDir)
  const plan = planDownload(index.files ?? {}, local)
  /** @type {string[]} */
  const adopted = []
  for (const item of plan.get) {
    assertSafeRel(item.rel)
    const url = `${channel}/${encodeRelativePath(item.rel)}`
    const response = await send(facts, { method: 'GET', url })
    if (response.status === 404) {
      throw new BackendError(
        `the remote index lists ${item.rel} but the file is missing`,
        { blocked: 'corrupt', status: 404 },
      )
    }
    if (response.status !== 200) throw statusError(response, 'GET', url)
    await writeFileAtomic(path.join(mirrorDir, ...item.rel.split('/')), response.body)
    adopted.push(item.rel)
  }
  /** @type {string[]} */
  const removed = []
  for (const rel of plan.remove) {
    assertSafeRel(rel)
    await rm(path.join(mirrorDir, ...rel.split('/')), { force: true })
    removed.push(rel)
  }
  return {
    reachable: true,
    targetMissing: false,
    remoteEmpty: false,
    snapshot: true,
    adopted,
    removed,
    notes: [],
    index,
  }
}

/**
 * Publish the local mirror as the channel snapshot.
 *
 * Order matters: collections, then file content, then deletions, then
 * `index.json`. The index is the commit point, so a reader either sees the old
 * snapshot or the new one.
 *
 * A 412 means someone published between the reconcile that produced
 * `previousIndex` and this upload; it is reported as `conflict` rather than
 * thrown, because the engine can fetch the newer snapshot and merge once.
 *
 * @param {{ url: string, username: string, password: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @param {{ mirrorDir: string, previousIndex?: Record<string, any> }} options
 * @returns {Promise<{ pushed: boolean, seeded: boolean, uploaded: number, removed: number, conflict: boolean, error?: string }>}
 */
export async function publishSnapshot(connection, options = {}) {
  const facts = connectionFacts(connection)
  const mirrorDir = String(options.mirrorDir ?? '')
  const previousIndex = options.previousIndex
  if (mirrorDir === '') {
    throw new BackendError('an upload needs a mirror directory', { blocked: 'unsupported' })
  }
  const channel = channelUrl(facts.url, facts.branch)
  const fresh = await readIndex(facts, channel)
  const conflict = { pushed: false, seeded: false, uploaded: 0, removed: 0, conflict: true }
  if (revisionOf(fresh) !== revisionOf(previousIndex)) return conflict
  await ensurePath(facts, facts.url, facts.branch)
  const local = await walkMirror(mirrorDir)
  const plan = planUpload(local, fresh?.files ?? {})
  const directories = new Set()
  for (const item of plan.put) {
    const parent = item.rel.includes('/') ? item.rel.slice(0, item.rel.lastIndexOf('/')) : ''
    if (parent !== '') directories.add(parent)
  }
  for (const rel of [...directories].sort((left, right) => left.length - right.length)) {
    await ensurePath(facts, channel, rel)
  }
  /** @type {Record<string, { sha256: string, bytes: number, etag?: string }>} */
  const files = { ...(fresh?.files ?? {}) }
  let uploaded = 0
  for (const item of plan.put) {
    assertSafeRel(item.rel)
    const url = `${channel}/${encodeRelativePath(item.rel)}`
    const body = await readFile(path.join(mirrorDir, ...item.rel.split('/')))
    const headers = { 'Content-Type': 'application/octet-stream' }
    const etag = previousIndex?.files?.[item.rel]?.etag
    if (typeof etag === 'string' && etag !== '') headers['If-Match'] = etag
    const response = await send(facts, { method: 'PUT', url, headers, body })
    if (response.status === 412) return conflict
    if (!isSuccess(response.status)) throw statusError(response, 'PUT', url)
    /** @type {{ sha256: string, bytes: number, etag?: string }} */
    const recorded = { sha256: item.sha256, bytes: item.bytes }
    const returned = response.headers.etag
    if (typeof returned === 'string' && returned !== '') recorded.etag = returned
    files[item.rel] = recorded
    uploaded += 1
  }
  let removed = 0
  for (const rel of plan.remove) {
    assertSafeRel(rel)
    const url = `${channel}/${encodeRelativePath(rel)}`
    const response = await send(facts, { method: 'DELETE', url })
    if (response.status === 412) return conflict
    if (response.status === 404) {
      delete files[rel]
      continue
    }
    if (!isSuccess(response.status)) throw statusError(response, 'DELETE', url)
    delete files[rel]
    removed += 1
  }
  const manifest = await readMirrorManifest(mirrorDir)
  const index = buildIndex({
    profile: facts.profile,
    device: manifest?.device,
    environment: manifest?.environment,
    files,
  })
  const indexBody = Buffer.from(`${JSON.stringify(index, null, 2)}\n`, 'utf8')
  const target = indexUrl(channel)
  const response = await send(facts, {
    method: 'PUT',
    url: target,
    headers: { 'Content-Type': 'application/json' },
    body: indexBody,
  })
  if (response.status === 412) return conflict
  if (!isSuccess(response.status)) throw statusError(response, 'PUT', target)
  return { pushed: true, seeded: fresh === undefined, uploaded, removed, conflict: false }
}

/**
 * Create every missing collection on the way to `relPath` below `startUrl`.
 *
 * A base like `https://host/dav/dsh` is created from the first path segment
 * down, so a fresh server needs no manual setup. A 405, 301 or 409 means the
 * collection is already there (the server may answer MKCOL for an existing
 * collection with any of them); with `startUrl` already ensured, a 409 cannot
 * mean a missing parent.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} startUrl
 * @param {string} relPath
 * @returns {Promise<void>}
 */
async function ensurePath(facts, startUrl, relPath) {
  const parsed = new URL(startUrl)
  const segments = parsed.pathname.split('/').filter(Boolean)
  let current = `${parsed.origin}/`
  for (let index = 0; index < segments.length; index += 1) {
    current = `${current}${segments[index]}/`
    await mkcol(facts, current)
  }
  const extra = String(relPath ?? '').split('/').filter(Boolean)
  for (const segment of extra) {
    current = `${current}${encodeURIComponent(segment)}/`
    await mkcol(facts, current)
  }
}

/**
 * Create one collection, treating "already exists" as success.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} url
 * @returns {Promise<void>}
 */
async function mkcol(facts, url) {
  const response = await send(facts, { method: 'MKCOL', url })
  if (isSuccess(response.status)) return
  if (response.status === 405 || response.status === 301 || response.status === 409) return
  throw statusError(response, 'MKCOL', url)
}

/**
 * The channels below the base that carry a snapshot of this profile.
 *
 * Channels are directories, not branches, so a branch such as `env/home-lab`
 * is two levels and a deeper one such as `team/office/home` is three. The search
 * is bounded at three levels and stops at a directory that has an `index.json`;
 * a channel's internal `profiles/` directory is never mistaken for one because
 * its parent already carries the index.
 *
 * @param {{ url: string, username: string, password: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @returns {Promise<{ reachable: true, targets: Array<{ name: string, manifest: Record<string, any>, indexSha?: string, updatedAt?: string, device?: string }> }>}
 */
export async function listTargets(connection) {
  const facts = connectionFacts(connection)
  const base = withSlash(facts.url)
  /** @type {Array<{ name: string, manifest: Record<string, any>, indexSha?: string, updatedAt?: string, device?: string }>} */
  const targets = []
  /** @type {Array<{ name: string, url: string, isCollection: boolean }>} */
  let frontier = (await listChildren(facts, base)).filter((entry) => entry.isCollection)
  const seen = new Set()
  for (let depth = 1; depth <= CHANNEL_DEPTH && frontier.length > 0; depth += 1) {
    /** @type {Array<{ name: string, url: string, isCollection: boolean }>} */
    const next = []
    for (const entry of frontier) {
      if (seen.has(entry.url)) continue
      seen.add(entry.url)
      const directory = withSlash(entry.url)
      const index = await readIndex(facts, directory)
      if (index !== undefined) {
        const manifest = await fetchManifest(facts, directory)
        if (manifest === undefined) continue
        if (typeof manifest.profile === 'string' && manifest.profile !== facts.profile) continue
        targets.push({
          name: entry.name,
          manifest,
          indexSha: typeof index.revision === 'string' ? index.revision : undefined,
          updatedAt: typeof manifest.updatedAt === 'string' ? manifest.updatedAt : undefined,
          device: typeof manifest.device === 'string' ? manifest.device : undefined,
        })
        continue
      }
      if (depth >= CHANNEL_DEPTH) continue
      for (const child of await listChildren(facts, directory)) {
        if (!child.isCollection) continue
        next.push({ name: `${entry.name}/${child.name}`, url: child.url, isCollection: child.isCollection })
      }
    }
    frontier = next
  }
  targets.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return { reachable: true, targets }
}

/**
 * Delete one channel collection.
 *
 * A server that answers the plain DELETE with a redirect or 405 does the
 * removal file by file: PROPFIND `Depth: infinity`, then DELETE from the
 * deepest entry up so no collection is removed while it still has children.
 *
 * @param {{ url: string, username: string, password: string, branch?: string, profile?: string, timeoutMs?: number }} connection
 * @param {string} name - channel path relative to the base, e.g. `env/home-lab`.
 * @returns {Promise<{ ok: true, removed: boolean }>}
 */
export async function deleteTarget(connection, name) {
  const facts = connectionFacts(connection)
  const channel = name === undefined || name === null || name === '' ? facts.branch : String(name)
  const target = withSlash(channelUrl(facts.url, channel))
  const response = await send(facts, { method: 'DELETE', url: target })
  if (isSuccess(response.status)) return { ok: true, removed: true }
  if (response.status === 404) return { ok: true, removed: false }
  if (response.status === 207 || response.status === 405 || response.status === 501) {
    await deleteRecursively(facts, target)
    return { ok: true, removed: true }
  }
  throw statusError(response, 'DELETE', target)
}

/**
 * Remove a collection file by file, deepest first.
 *
 * @param {{ url: string, username: string, password: string, timeoutMs: number }} facts
 * @param {string} target - collection URL, with a trailing slash.
 * @returns {Promise<void>}
 */
async function deleteRecursively(facts, target) {
  const listing = await send(facts, { method: 'PROPFIND', url: target, headers: { Depth: 'infinity' } })
  if (listing.status === 404) return
  if (listing.status !== 207) {
    if (listing.status === 405 || listing.status === 501) throw recursiveUnsupported(target)
    throw statusError(listing, 'PROPFIND', target)
  }
  const { hrefs } = parseMultistatus(listing.body.toString('utf8'))
  const targetDepth = decodePathDepth(target)
  /** @type {Map<string, number>} */
  const entries = new Map()
  for (const entry of hrefs) {
    const url = new URL(entry.href, target).toString()
    const depth = decodePathDepth(url)
    if (depth < targetDepth) continue
    entries.set(url, depth)
  }
  const ordered = [...entries.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([url]) => url)
  for (const url of ordered) {
    const response = await send(facts, { method: 'DELETE', url })
    if (response.status === 404) continue
    if (response.status === 405 || response.status === 501) throw recursiveUnsupported(url)
    if (!isSuccess(response.status)) throw statusError(response, 'DELETE', url)
  }
}

/**
 * The one failure a server without recursive DELETE deserves to be told about.
 *
 * @param {string} url
 * @returns {BackendError}
 */
function recursiveUnsupported(url) {
  return new BackendError(
    `the WebDAV server does not support deleting a collection recursively (DELETE ${safeUrl(url)} was refused); remove the folder on the server directly`,
    { blocked: 'unsupported' },
  )
}

/**
 * The remote target as a person should read it; never a credential.
 *
 * @param {{ url?: string, branch?: string }} connection
 * @returns {string}
 */
export function describe(connection) {
  const base = sanitizeUrl(connection?.url ?? '')
  if (base === '') return 'WebDAV (not configured)'
  const branch = normalizeBranch(connection?.branch)
  const target = branch === '' ? base : `${base}/${branch}`
  return `WebDAV ${redactSecrets(target)}`
}

/** @type {number} */
let temporaryCounter = 0

/**
 * Write a file so a reader either sees the old content or the new one.
 *
 * @param {string} target @param {Buffer} content
 * @returns {Promise<void>}
 */
async function writeFileAtomic(target, content) {
  await mkdir(path.dirname(target), { recursive: true })
  temporaryCounter += 1
  const temporary = `${target}.${process.pid}.${temporaryCounter}.tmp`
  await writeFile(temporary, content)
  await rename(temporary, target)
}

/**
 * Refuse an index entry that would escape the mirror.
 *
 * @param {unknown} rel
 * @returns {void}
 */
function assertSafeRel(rel) {
  const text = typeof rel === 'string' ? rel : ''
  const segments = text.split('/')
  const unsafe = text === ''
    || text.startsWith('/')
    || segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  if (unsafe) {
    throw new BackendError(
      `the remote index names a path a mirror cannot hold: ${redactSecrets(text)}`,
      { blocked: 'corrupt' },
    )
  }
}

/**
 * One relative POSIX path as a URL path, segment by segment.
 *
 * @param {string} rel
 * @returns {string}
 */
function encodeRelativePath(rel) {
  return rel.split('/').map((segment) => encodeURIComponent(segment)).join('/')
}

/** @param {Record<string, any> | undefined} index @param {string} rel @returns {boolean} */
function hasFile(index, rel) {
  return index?.files !== undefined && index.files !== null && typeof index.files === 'object'
    && Object.prototype.hasOwnProperty.call(index.files, rel)
}

/** @param {Record<string, any> | undefined} index @returns {string | undefined} */
function revisionOf(index) {
  return typeof index?.revision === 'string' ? index.revision : undefined
}

/**
 * How many path segments a URL holds; used to delete deepest entries first.
 *
 * @param {string} url
 * @returns {number}
 */
function decodePathDepth(url) {
  const pathname = decodeURIComponent(new URL(url).pathname)
  return pathname.split('/').filter(Boolean).length
}

/**
 * The manifest this device is about to publish, read from the mirror.
 *
 * @param {string} mirrorDir
 * @returns {Promise<Record<string, any> | undefined>}
 */
async function readMirrorManifest(mirrorDir) {
  try {
    const parsed = JSON.parse(await readFile(path.join(mirrorDir, MANIFEST_FILE), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

