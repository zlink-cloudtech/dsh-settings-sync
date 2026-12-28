/**
 * The offline archive folder: one directory of `.zip` files, each one version.
 *
 * This module only knows about files. It names archives, lists a folder,
 * caches what each zip describes, and browses the local file system for the
 * folder and file pickers. It never opens a git repository and never reads
 * the remote sync state, which is what keeps the two version stores apart.
 * The engine turns one listed archive into a staged snapshot and applies it
 * with the same code a download or a restore uses.
 */
import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { ARCHIVE_FORMAT, ARCHIVE_VERSION } from './archive.js'
import { readZipEntries } from './zip.js'

/** Version of the listing cache layout; a different value is simply rebuilt. */
const INDEX_VERSION = 1

/** Longest environment segment a file name carries. */
const NAME_SEGMENT_MAX = 40

/**
 * One file-name segment: letters and digits of any script and `-`.
 *
 * `_` separates the segments of a name, so it is replaced like every other
 * character a file system or a shell could misread.
 *
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
export function nameSegment(value, fallback) {
  const cleaned = String(value ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
  const cut = Array.from(cleaned).slice(0, NAME_SEGMENT_MAX).join('').replace(/-+$/g, '')
  return cut === '' ? fallback : cut
}

/** @param {number} value */
const pad = (value) => String(value).padStart(2, '0')

/**
 * `YYYYMMDD-HHmmss` in this machine's time zone.
 *
 * @param {Date} at
 * @returns {string}
 */
export function nameStamp(at) {
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`
    + `-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
}

/**
 * The file name of one archive: `<profile>_<environment>_<YYYYMMDD-HHmmss>_<device>.zip`.
 *
 * The environment is its display name (any script is kept), falling back to
 * the branch; the device drops the `.local` suffix macOS adds to host names.
 *
 * @param {{ profile: string, environment?: string, branch?: string, device?: string, at?: Date }} input
 * @returns {string}
 */
export function archiveFileName({ profile, environment, branch, device, at = new Date() }) {
  const env = nameSegment(environment, nameSegment(branch, 'default'))
  const machine = nameSegment(String(device ?? '').replace(/\.local(?=-|$)/i, ''), 'device')
  return `${nameSegment(profile, 'profile')}_${env}_${nameStamp(at)}_${machine}.zip`
}

/**
 * Whether a string is one archive id: a plain `.zip` file name.
 *
 * The id comes from the page, so it must never name another directory.
 *
 * @param {unknown} id
 * @returns {id is string}
 */
export function isArchiveId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 255) return false
  if (id.includes('/') || id.includes('\\') || id.includes('\u0000')) return false
  if (id === '.' || id === '..' || id.startsWith('.')) return false
  return /\.zip$/i.test(id)
}

/**
 * Expand `~` and require an absolute directory path.
 *
 * @param {unknown} value
 * @returns {string | undefined} undefined when the value is not usable.
 */
export function expandDirectory(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return undefined
  let candidate = raw
  if (candidate === '~') candidate = homedir()
  else if (candidate.startsWith('~/')) candidate = path.join(homedir(), candidate.slice(2))
  if (!path.isAbsolute(candidate)) return undefined
  return path.resolve(candidate)
}

/** @param {Uint8Array} bytes */
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** @param {Buffer | undefined} bytes */
function parseObject(bytes) {
  if (bytes === undefined) return undefined
  try {
    const parsed = JSON.parse(bytes.toString('utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Describe one archive from its marker and manifest only.
 *
 * @param {string} file - absolute path.
 * @param {string} profile
 * @returns {Promise<{ ok: true, row: Record<string, any> } | { ok: false, reason: 'foreign-profile' | 'corrupt' }>}
 */
async function describeArchive(file, profile) {
  let read
  try {
    read = await readZipEntries(file, ['archive.json', 'manifest.json'])
  } catch {
    return { ok: false, reason: 'corrupt' }
  }
  const document = parseObject(read.entries.get('archive.json'))
  const manifest = parseObject(read.entries.get('manifest.json'))
  if (document === undefined || manifest === undefined) return { ok: false, reason: 'corrupt' }
  if (document.format !== ARCHIVE_FORMAT || document.schemaVersion !== ARCHIVE_VERSION) return { ok: false, reason: 'corrupt' }
  if (document.profile !== profile || manifest.profile !== profile) return { ok: false, reason: 'foreign-profile' }
  const environment = document.environment !== null && typeof document.environment === 'object'
    ? document.environment
    : manifest.environment ?? null
  const files = manifest.files !== null && typeof manifest.files === 'object' ? Object.keys(manifest.files) : []
  const data = manifest.data !== null && typeof manifest.data === 'object' ? Object.keys(manifest.data) : []
  return {
    ok: true,
    row: {
      createdAt: typeof document.createdAt === 'string' ? document.createdAt : null,
      branch: typeof document.branch === 'string' ? document.branch : environment?.branch ?? null,
      environment: environment === null ? null : {
        id: environment.id ?? null,
        name: environment.name ?? null,
        branch: environment.branch ?? null,
      },
      device: typeof manifest.device === 'string' ? manifest.device : null,
      files: files.map((rel) => rel.slice(`profiles/${profile}/`.length)),
      dataPaths: data,
      compatibility: manifest.compatibility ?? null,
      entries: read.count,
    },
  }
}

/**
 * List the archives of one profile in a folder, newest first.
 *
 * Each zip is described once and remembered by name, size and modification
 * time, so a folder of large archives is not re-read on every page.
 * Archives of another profile and unreadable files are counted, not listed.
 *
 * @param {string} dir
 * @param {{ profile: string, cacheFile: string }} options
 * @returns {Promise<{ exists: boolean, archives: Array<Record<string, any>>, skipped: { foreign: number, corrupt: number } }>}
 */
export async function listArchives(dir, { profile, cacheFile }) {
  let names
  try {
    names = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, archives: [], skipped: { foreign: 0, corrupt: 0 } }
    throw error
  }
  const cache = await readCache(cacheFile, dir, profile)
  /** @type {Record<string, any>} */
  const nextCache = {}
  const archives = []
  const skipped = { foreign: 0, corrupt: 0 }
  for (const entry of names) {
    if (!entry.isFile() || !isArchiveId(entry.name)) continue
    const file = path.join(dir, entry.name)
    let info
    try {
      info = await lstat(file)
    } catch {
      continue
    }
    if (!info.isFile()) continue
    const key = `${info.size}:${Math.trunc(info.mtimeMs)}`
    let described = cache[entry.name]?.key === key ? cache[entry.name].value : undefined
    if (described === undefined) {
      const result = await describeArchive(file, profile)
      described = result.ok ? { ok: true, row: result.row } : { ok: false, reason: result.reason }
    }
    nextCache[entry.name] = { key, value: described }
    if (!described.ok) {
      if (described.reason === 'foreign-profile') skipped.foreign += 1
      else skipped.corrupt += 1
      continue
    }
    archives.push({
      id: entry.name,
      bytes: info.size,
      ...described.row,
      at: described.row.createdAt ?? new Date(info.mtimeMs).toISOString(),
    })
  }
  archives.sort((left, right) => (left.at < right.at ? 1 : left.at > right.at ? -1 : left.id < right.id ? 1 : -1))
  await writeCache(cacheFile, dir, profile, nextCache)
  return { exists: true, archives, skipped }
}

/** @returns {Promise<Record<string, any>>} */
async function readCache(cacheFile, dir, profile) {
  try {
    const parsed = JSON.parse(await readFile(cacheFile, 'utf8'))
    if (parsed?.version !== INDEX_VERSION || parsed.dir !== dir || parsed.profile !== profile) return {}
    return parsed.entries !== null && typeof parsed.entries === 'object' ? parsed.entries : {}
  } catch {
    return {}
  }
}

async function writeCache(cacheFile, dir, profile, entries) {
  try {
    await mkdir(path.dirname(cacheFile), { recursive: true })
    const temporary = `${cacheFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(temporary, JSON.stringify({ version: INDEX_VERSION, dir, profile, entries }) + '\n', 'utf8')
    await rename(temporary, cacheFile)
  } catch {
    // The cache only saves work; a listing without it is still correct.
  }
}

/**
 * A name in `dir` that does not exist yet: `name`, then `name-2`, `name-3`…
 *
 * @param {string} dir
 * @param {string} name
 * @returns {Promise<string>} the free file name.
 */
export async function freeName(dir, name) {
  const stem = name.replace(/\.zip$/i, '')
  let candidate = name
  for (let count = 2; await present(path.join(dir, candidate)); count += 1) candidate = `${stem}-${count}.zip`
  return candidate
}

/** @param {string} target */
async function present(target) {
  try {
    await lstat(target)
    return true
  } catch {
    return false
  }
}

/**
 * The archive in `dir` with exactly these bytes, if there is one.
 *
 * Only files of the same size are hashed, so a load into a large folder reads
 * almost nothing.
 *
 * @param {string} dir
 * @param {Buffer} bytes
 * @returns {Promise<string | undefined>} the id of the matching archive.
 */
export async function findSameArchive(dir, bytes) {
  let names
  try {
    names = await readdir(dir, { withFileTypes: true })
  } catch {
    return undefined
  }
  const digest = sha256(bytes)
  for (const entry of names) {
    if (!entry.isFile() || !isArchiveId(entry.name)) continue
    const file = path.join(dir, entry.name)
    try {
      const info = await lstat(file)
      if (!info.isFile() || info.size !== bytes.length) continue
      if (sha256(await readFile(file)) === digest) return entry.name
    } catch {
      // A file that cannot be read is not the same archive.
    }
  }
  return undefined
}

/**
 * List one local directory for the folder and file pickers.
 *
 * Read-only: only names and sizes are returned, never contents. Symbolic
 * links are skipped so a listing cannot be walked out of the tree it shows,
 * and only directories (plus `.zip` files in `zip` mode) are listed.
 *
 * @param {unknown} input - an absolute path or `~`; empty starts at the home directory.
 * @param {{ mode?: 'dir' | 'zip' }} [options]
 * @returns {Promise<{ path: string, parent: string | null, home: string, entries: Array<{ name: string, path: string, kind: 'directory' | 'file', size: number, hidden: boolean }> }>}
 */
export async function browseLocal(input, { mode = 'dir' } = {}) {
  const start = String(input ?? '').trim() === '' ? homedir() : expandDirectory(input)
  if (start === undefined) throw new Error('the path must be absolute or start with ~/')
  let info
  try {
    info = await lstat(start)
  } catch {
    throw new Error(`"${start}" does not exist`)
  }
  if (!info.isDirectory()) throw new Error(`"${start}" is not a directory`)
  let children
  try {
    children = await readdir(start, { withFileTypes: true })
  } catch {
    throw new Error(`"${start}" cannot be read`)
  }
  const entries = []
  for (const child of children) {
    if (child.isSymbolicLink()) continue
    const childPath = path.join(start, child.name)
    if (child.isDirectory()) {
      entries.push({ name: child.name, path: childPath, kind: 'directory', size: 0, hidden: child.name.startsWith('.') })
    } else if (mode === 'zip' && child.isFile() && /\.zip$/i.test(child.name)) {
      const size = await lstat(childPath).then((stats) => stats.size, () => 0)
      entries.push({ name: child.name, path: childPath, kind: 'file', size, hidden: child.name.startsWith('.') })
    }
  }
  entries.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  })
  const parent = path.dirname(start)
  return { path: start, parent: parent === start ? null : parent, home: homedir(), entries }
}
