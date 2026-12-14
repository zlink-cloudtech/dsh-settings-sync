/**
 * Pure helpers for the WebDAV backend.
 *
 * A WebDAV channel is a directory that holds the current snapshot only: the
 * same files the git backend commits, plus one `index.json` that lists them.
 * Everything here works on plain values (a directory on disk, a map of relative
 * paths, an XML string), so the transport in `webdav.js` stays about HTTP and
 * this part can be tested without a server.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { redactSecrets, sanitizeUrl } from './index.js'

/** Name of the commit-point file inside one channel. */
export const indexName = 'index.json'
/** Same value under the name the layout description uses. */
export const indexPath = indexName

/** File that describes a snapshot; never removed by a download plan. */
const MANIFEST_FILE = 'manifest.json'

/** Prefix every portable profile file lives under inside a snapshot. */
const PROFILES_PREFIX = 'profiles/'

/** @param {Buffer | string} value */
function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Walk one local mirror and describe every file it would publish.
 *
 * The mirror is the engine git worktree, so it carries a `.git` directory that
 * is not part of a snapshot, and an interrupted download may leave `.tmp` files
 * behind. Both are skipped, as is the root `index.json`: that file describes the
 * remote state and is written last, by the transport.
 *
 * @param {string} rootDir - absolute path of the mirror.
 * @returns {Promise<Record<string, { sha256: string, bytes: number }>>} POSIX-relative
 *   path to digest; an absent directory yields `{}`.
 */
export async function walkMirror(rootDir) {
  /** @type {Record<string, { sha256: string, bytes: number }>} */
  const files = {}
  if (typeof rootDir !== 'string' || rootDir === '') return files
  await collect(rootDir, '', files)
  return files
}

/**
 * @param {string} directory - absolute directory.
 * @param {string} prefix - raw (unencoded) POSIX prefix.
 * @param {Record<string, { sha256: string, bytes: number }>} files - accumulator.
 */
async function collect(directory, prefix, files) {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  for (const entry of entries) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      // The mirror is a git worktree; .git is version-store plumbing, not a
      // snapshot file, wherever it appears.
      if (entry.name === '.git') continue
      await collect(path.join(directory, entry.name), rel, files)
      continue
    }
    if (!entry.isFile()) continue
    if (prefix === '' && entry.name === indexName) continue
    if (entry.name.endsWith('.tmp')) continue
    const absolute = path.join(directory, entry.name)
    const bytes = await readFile(absolute)
    files[rel] = { sha256: sha256(bytes), bytes: bytes.length }
  }
}

/**
 * Build the remote `index.json` for one snapshot.
 *
 * `revision` is derived from the file contents, so two devices that hold the
 * same snapshot compute the same revision without trusting a timestamp; the
 * transport compares it with the previous one to detect a concurrent publish.
 *
 * @param {{ profile: string, device?: string, environment?: unknown, files: Record<string, { sha256?: string, bytes?: number, etag?: string }> }} input
 * @returns {{ schemaVersion: 1, profile: string, device?: string, environment?: unknown, updatedAt: string, revision: string, files: Record<string, { sha256: string, bytes: number, etag?: string }> }}
 */
export function buildIndex({ profile, device, environment, files }) {
  /** @type {Record<string, { sha256: string, bytes: number, etag?: string }>} */
  const normalized = {}
  const lines = []
  for (const rel of Object.keys(files ?? {}).sort()) {
    const entry = files[rel]
    if (entry === undefined || typeof entry.sha256 !== 'string') continue
    /** @type {{ sha256: string, bytes: number, etag?: string }} */
    const recorded = { sha256: entry.sha256, bytes: Number(entry.bytes ?? 0) }
    if (typeof entry.etag === 'string' && entry.etag !== '') recorded.etag = entry.etag
    normalized[rel] = recorded
    lines.push(`${rel}\u0000${entry.sha256}`)
  }
  const revision = sha256(lines.sort().join('\n')).slice(0, 16)
  return {
    schemaVersion: 1,
    profile: String(profile ?? ''),
    ...(device === undefined ? {} : { device: String(device) }),
    ...(environment === undefined ? {} : { environment }),
    updatedAt: new Date().toISOString(),
    revision,
    files: normalized,
  }
}

/**
 * What an upload has to change.
 *
 * `remove` only ever names a path the remote index lists: a WebDAV channel may
 * be a shared directory, and a file this plugin never published is none of its
 * business.
 *
 * @param {Record<string, { sha256?: string, bytes?: number }>} localFiles
 * @param {Record<string, { sha256?: string, bytes?: number }>} remoteFiles
 * @returns {{ put: Array<{ rel: string, sha256: string, bytes: number }>, remove: string[] }}
 */
export function planUpload(localFiles, remoteFiles) {
  const local = localFiles ?? {}
  const remote = remoteFiles ?? {}
  /** @type {Array<{ rel: string, sha256: string, bytes: number }>} */
  const put = []
  for (const rel of Object.keys(local).sort()) {
    const entry = local[rel]
    if (entry === undefined || typeof entry.sha256 !== 'string') continue
    if (remote[rel]?.sha256 === entry.sha256) continue
    put.push({ rel, sha256: entry.sha256, bytes: Number(entry.bytes ?? 0) })
  }
  const remove = Object.keys(remote)
    .filter((rel) => local[rel] === undefined)
    .sort()
  return { put, remove }
}

/**
 * Whether a path belongs to a snapshot rather than to the mirror own git
 * plumbing or to a file the engine keeps outside `profiles/`.
 *
 * @param {string} rel
 * @returns {boolean}
 */
function isSnapshotPath(rel) {
  return rel === MANIFEST_FILE || rel.startsWith(PROFILES_PREFIX)
}

/**
 * What a download has to change.
 *
 * The mirror is made to match the snapshot for the paths the snapshot owns; a
 * file outside that namespace (the `.git` directory, or anything else the
 * engine keeps in the worktree) is left alone.
 *
 * @param {Record<string, { sha256?: string, bytes?: number }>} remoteFiles
 * @param {Record<string, { sha256?: string, bytes?: number }>} localFiles
 * @returns {{ get: Array<{ rel: string, sha256: string, bytes: number }>, remove: string[] }}
 */
export function planDownload(remoteFiles, localFiles) {
  const remote = remoteFiles ?? {}
  const local = localFiles ?? {}
  /** @type {Array<{ rel: string, sha256: string, bytes: number }>} */
  const get = []
  for (const rel of Object.keys(remote).sort()) {
    const entry = remote[rel]
    if (entry === undefined || typeof entry.sha256 !== 'string') continue
    if (local[rel]?.sha256 === entry.sha256) continue
    get.push({ rel, sha256: entry.sha256, bytes: Number(entry.bytes ?? 0) })
  }
  const remove = Object.keys(local)
    .filter((rel) => isSnapshotPath(rel) && remote[rel] === undefined)
    .sort()
  return { get, remove }
}

/** @param {string} text */
function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Read the `<D:multistatus>` body of a PROPFIND response.
 *
 * Deliberately tolerant: prefixes differ between servers (`D:`, `d:`, none at
 * all), attribute order is not guaranteed, and only two facts are needed. A
 * regular expression is enough for that and keeps the bundle dependency-free.
 *
 * @param {string} xml
 * @returns {{ hrefs: Array<{ href: string, isCollection: boolean }> }}
 */
export function parseMultistatus(xml) {
  /** @type {Array<{ href: string, isCollection: boolean }>} */
  const hrefs = []
  const text = String(xml ?? '')
  const responsePattern = /<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi
  let match
  while ((match = responsePattern.exec(text)) !== null) {
    const body = match[1] ?? ''
    const hrefMatch = /<(?:[\w.-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?href>/i.exec(body)
    if (hrefMatch === null) continue
    const raw = decodeXmlEntities((hrefMatch[1] ?? '').trim())
    let href
    try {
      href = decodeURIComponent(raw)
    } catch {
      // A percent sign that is not an escape: keep the text as the server sent it.
      href = raw
    }
    hrefs.push({ href, isCollection: /<(?:[\w.-]+:)?collection\b/i.test(body) })
  }
  return { hrefs }
}

/**
 * One branch name as a relative URL path.
 *
 * Every `/` is a directory separator, so `env/foo` becomes two nested
 * collections; each segment is percent-encoded on its own so a space or a CJK
 * name survives the trip without turning the separator into `%2F`.
 *
 * @param {string} branch
 * @returns {string}
 */
export function channelRelativePath(branch) {
  return String(branch ?? '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/**
 * The full URL of one channel.
 *
 * @param {string} base - sanitised WebDAV base address.
 * @param {string} branch
 * @returns {string}
 */
export function channelUrl(base, branch) {
  const root = String(base ?? '').replace(/\/+$/, '')
  const rel = channelRelativePath(branch)
  return rel === '' ? root : `${root}/${rel}`
}

/**
 * The `Authorization` value for HTTP Basic, or `undefined` when no user name is
 * configured (an open server must not receive an empty credential header).
 *
 * @param {string} username
 * @param {string} password
 * @returns {string | undefined}
 */
export function credentialsHeader(username, password) {
  const user = String(username ?? '')
  if (user === '') return undefined
  const encoded = Buffer.from(`${user}:${String(password ?? '')}`, 'utf8').toString('base64')
  return `Basic ${encoded}`
}

/** Lower-case reason phrases used in error messages. */
const STATUS_PHRASES = Object.freeze({
  301: 'moved permanently',
  302: 'found',
  303: 'see other',
  307: 'temporary redirect',
  308: 'permanent redirect',
  400: 'bad request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not found',
  405: 'method not allowed',
  409: 'conflict',
  412: 'precondition failed',
  413: 'payload too large',
  423: 'locked',
  424: 'failed dependency',
  500: 'server error',
  501: 'not implemented',
  502: 'bad gateway',
  503: 'service unavailable',
  504: 'gateway timeout',
  507: 'insufficient storage',
})

/**
 * Turn an HTTP status into the failure class the engine and the settings page
 * understand.
 *
 * The message is the one a person reads: the method says what was attempted,
 * the status says why, and the URL is sanitised so a password embedded in an
 * address can never reach a page or a log.
 *
 * @param {{ status: number, method: string, url: string }} input
 * @returns {{ blocked: string, message: string }}
 */
export function httpErrorFrom({ status, method, url }) {
  const code = Number(status)
  const verb = String(method ?? 'REQUEST').toUpperCase()
  const phrase = STATUS_PHRASES[code] ?? 'unexpected status'
  const target = redactSecrets(sanitizeUrl(url))
  let blocked = 'http'
  if (code === 401 || code === 403) blocked = 'auth'
  else if (code === 404) blocked = 'not-found'
  else if (code === 405 || code === 501) blocked = 'unsupported'
  else if (code === 409) blocked = 'conflict'
  else if (code === 412) blocked = 'precondition'
  else if (code === 423) blocked = 'locked'
  else if (code === 413 || code === 507) blocked = 'quota'
  else if (code >= 500) blocked = 'server'
  else if (code >= 300 && code < 400) blocked = 'unsupported'
  const action = code >= 300 && code < 400 ? 'was redirected with' : 'was refused with'
  return { blocked, message: `WebDAV ${verb} ${target} ${action} ${code} (${phrase})` }
}
