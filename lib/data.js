/**
 * Plugin data outside the profile directory.
 *
 * Plugins keep their own state under the Harness home: a settings file such as
 * `dsh-ssh.json` next to the profiles, or one document per storage domain such
 * as `storages/workspace.json`. The Harness publishes no registry of those
 * paths — a storage domain is opened by name and a plugin that writes its own
 * file decides the name itself — so this module carries the curated list, the
 * path rules, and the tree operations the engine needs to move a path between
 * the home and the sync worktree.
 *
 * Everything here works on plain paths and has no DSH import, so the engine
 * stays drivable on a machine without a usable profile.
 */
import { createHash } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Largest single file this module will hash or read into memory. */
const MAX_FILE_BYTES = 256 * 1024 * 1024

/** How many text files a credential scan will read inside one directory. */
const MAX_SCAN_FILES = 200

/** A path problem the settings page can explain: `code` is stable, message is not. */
export class DataPathError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'DataPathError'
    this.code = code
  }
}

/**
 * Paths a first install offers to back up.
 *
 * One entry, small, present on every machine that has opened the app once, and
 * made of hand-made choices (workspace names and their directory). Everything
 * else is discoverable from the recommended list rather than switched on here.
 */
export const DEFAULT_DATA_PATHS = Object.freeze(['storages/workspace.json'])

/**
 * Recommended list shown by the settings page.
 *
 * `id` selects the localized description on the client; `path` is what the
 * plugin actually stores, relative to `$DSH_HOME`. `{profile}` stands for the
 * directory name of the running profile and is expanded when the list is
 * described. `plugins` names the packages that write the path: the entry is
 * recommended only while one of them is installed in the profile. An entry
 * without `plugins` belongs to DSH itself and is always recommended. The list
 * is a suggestion: any other path can be added, and every entry here can be
 * removed.
 */
export const KNOWN_DATA_PATHS = Object.freeze([
  { id: 'workspace', path: 'storages/workspace.json' },
  { id: 'ssh', path: 'dsh-ssh.json', plugins: ['@zlink-cloudtech/dsh-ssh', '@zlink-cloudtech/dsh-remote'] },
  { id: 'windowsMcp', path: 'dsh-windows-mcp.versions.json', plugins: ['dsh-windows-mcp'] },
  { id: 'taskBoard', path: 'task-board/ledger-v2.json', plugins: ['@linxin666/dsh-client-ui-task-board'] },
  { id: 'agents', path: 'AGENTS.md' },
  { id: 'marketFavorites', path: 'profiles/{profile}/.dsh-market/state.json', plugins: ['dshmarket'] },
])

/**
 * Plugin Market's durable choices (favorites, groups, notes, disabled plugins)
 * live in the profile's `.dsh-market/state.json`. The path sits under
 * `profiles/`, but the market reads the file back as user choices rather than
 * rebuilding it, so the `profiles/` warning must not apply to this one file.
 */
const PROFILE_MARKET_STATE = /^profiles\/[^/]+\/\.dsh-market\/state\.json$/

/**
 * Shapes worth warning about before a path is added.
 *
 * These never block an addition: the settings page shows the consequence and
 * the user decides. The identifiers are translated on the client.
 */
const WARNING_RULES = Object.freeze([
  {
    id: 'credentials',
    test: (rel) =>
      /(^|\/)(\.credentials\.yaml|\.env|\.anonymous-user-id)$/.test(rel) ||
      /\.(pem|key|p12|pfx)$/i.test(rel) ||
      /(^|\/)id_[a-z0-9]+$/i.test(rel),
  },
  {
    id: 'sessions',
    test: (rel) => /^(sessions|logs|attachments)(\/|$)/.test(rel),
  },
  {
    id: 'generated',
    test: (rel) =>
      /^(storages\/(session_projcache|dsh-context)|settings-sync)(\/|$)/.test(rel) ||
      (/^profiles(\/|$)/.test(rel) && !PROFILE_MARKET_STATE.test(rel)),
  },
  {
    id: 'connector',
    test: (rel) => /^storages\/mcp_connector(\.json|\/|_)/.test(rel),
  },
])

/** @param {string} value */
function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Resolve a home-relative path and prove it stays inside the home.
 *
 * @param {string} home - absolute `$DSH_HOME`.
 * @param {string} rel - home-relative path, using `/` separators.
 * @returns {string} the absolute path.
 * @throws {DataPathError} when the path is absolute elsewhere or climbs out.
 */
export function dataAbsPath(home, rel) {
  const normalized = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (normalized.length === 0) return path.resolve(home)
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new DataPathError('invalid-path', `"${rel}" is not a plain relative path`)
  }
  const absolute = path.resolve(home, ...segments)
  const root = path.resolve(home)
  if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
    throw new DataPathError('outside-home', `"${rel}" points outside the Harness home`)
  }
  return absolute
}

/**
 * Normalize one user-supplied path for storage in the configuration.
 *
 * Accepts what the browser dialog and a hand-typed value both produce: an
 * absolute path inside the home is rebased, a relative one is used as written.
 *
 * @param {string} home
 * @param {string} value
 * @returns {{ ok: true, path: string } | { ok: false, code: string, message: string }}
 */
export function normalizeDataPath(home, value) {
  const raw = String(value ?? '').trim()
  if (raw.length === 0) return { ok: false, code: 'empty', message: 'the path is empty' }
  try {
    let relative = raw.replace(/\\/g, '/')
    if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) {
      const absolute = path.resolve(raw)
      const root = path.resolve(home)
      if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
        return { ok: false, code: 'outside-home', message: `"${raw}" is not inside the Harness home` }
      }
      relative = path.relative(root, absolute).split(path.sep).join('/')
    }
    dataAbsPath(home, relative)
    return { ok: true, path: relative.replace(/\/+$/, '') }
  } catch (error) {
    const code = error instanceof DataPathError ? error.code : 'invalid-path'
    return { ok: false, code, message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Normalize a whole list, dropping duplicates and invalid entries.
 *
 * @param {string} home
 * @param {unknown} values
 * @returns {{ paths: string[], rejected: Array<{ value: string, code: string, message: string }> }}
 */
export function normalizeDataPaths(home, values) {
  const seen = new Set()
  const paths = []
  const rejected = []
  if (!Array.isArray(values)) return { paths, rejected }
  for (const value of values) {
    if (typeof value !== 'string') continue
    const result = normalizeDataPath(home, value)
    if (!result.ok) {
      rejected.push({ value, code: result.code, message: result.message })
      continue
    }
    if (seen.has(result.path)) continue
    seen.add(result.path)
    paths.push(result.path)
  }
  return { paths, rejected }
}

/** @param {string} absolute */
async function lstatOrUndefined(absolute) {
  try {
    return await lstat(absolute)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Walk one directory tree in a stable order.
 *
 * Symlinks are reported but never followed: a data directory that points
 * outside itself must not drag that target into the repository.
 *
 * @param {string} root - absolute directory.
 * @param {string} [prefix] - relative path accumulated so far.
 * @returns {AsyncGenerator<{ rel: string, abs: string, kind: 'file' | 'directory' | 'symlink' | 'other' }>}
 */
async function* walkTree(root, prefix = '') {
  const directory = prefix.length === 0 ? root : path.join(root, ...prefix.split('/'))
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  for (const entry of entries) {
    const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    const abs = path.join(root, ...rel.split('/'))
    if (entry.isSymbolicLink()) {
      yield { rel, abs, kind: 'symlink' }
    } else if (entry.isDirectory()) {
      yield { rel, abs, kind: 'directory' }
      yield* walkTree(root, rel)
    } else if (entry.isFile()) {
      yield { rel, abs, kind: 'file' }
    } else {
      yield { rel, abs, kind: 'other' }
    }
  }
}

/**
 * Summarize one path: what it is, how large, and what a restore would touch.
 *
 * @param {string} absolute
 * @returns {Promise<{ exists: boolean, kind?: 'file' | 'directory' | 'other', bytes?: number,
 *   files?: number, emptyDirectories?: number, skipped?: number }>}
 */
export async function describePath(absolute) {
  const info = await lstatOrUndefined(absolute)
  if (info === undefined) return { exists: false }
  if (info.isFile()) return { exists: true, kind: 'file', bytes: info.size, files: 1, emptyDirectories: 0, skipped: 0 }
  if (!info.isDirectory()) return { exists: true, kind: 'other', bytes: 0, files: 0, emptyDirectories: 0, skipped: 1 }

  let bytes = 0
  let files = 0
  let emptyDirectories = 0
  let skipped = 0
  const directories = []
  for await (const entry of walkTree(absolute)) {
    if (entry.kind === 'file') {
      files += 1
      try {
        bytes += (await lstat(entry.abs)).size
      } catch {
        // A file that vanished mid-walk simply does not count.
      }
    } else if (entry.kind === 'directory') {
      directories.push(entry.abs)
    } else {
      skipped += 1
    }
  }
  for (const directory of directories) {
    try {
      if ((await readdir(directory)).length === 0) emptyDirectories += 1
    } catch {
      // Unreadable directory: not an empty one.
    }
  }
  return { exists: true, kind: 'directory', bytes, files, emptyDirectories, skipped }
}

/**
 * Content digest of one path.
 *
 * A file is hashed by its bytes. A directory is hashed by the sorted list of
 * `relative path + file digest`, so two trees with the same content produce the
 * same digest on any machine, regardless of timestamps or directory order.
 *
 * @param {string} absolute
 * @returns {Promise<{ kind: 'file' | 'directory', sha256: string, bytes: number, files: number,
 *   emptyDirectories: number, skipped: number } | undefined>} undefined when absent.
 */
export async function hashPath(absolute) {
  const info = await lstatOrUndefined(absolute)
  if (info === undefined) return undefined
  if (info.isFile()) {
    if (info.size > MAX_FILE_BYTES) {
      throw new DataPathError('file-too-large', `${path.basename(absolute)} is larger than 256 MB`)
    }
    const bytes = await readFile(absolute)
    return { kind: 'file', sha256: sha256(bytes), bytes: bytes.length, files: 1, emptyDirectories: 0, skipped: 0 }
  }
  if (!info.isDirectory()) {
    throw new DataPathError('unsupported', `${path.basename(absolute)} is not a file or directory`)
  }

  const lines = []
  const directories = []
  let bytes = 0
  let files = 0
  let emptyDirectories = 0
  let skipped = 0
  for await (const entry of walkTree(absolute)) {
    if (entry.kind === 'file') {
      const content = await readFile(entry.abs)
      if (content.length > MAX_FILE_BYTES) {
        throw new DataPathError('file-too-large', `${entry.rel} is larger than 256 MB`)
      }
      lines.push(`${entry.rel}\u0000${sha256(content)}`)
      bytes += content.length
      files += 1
    } else if (entry.kind === 'directory') {
      directories.push(entry.abs)
    } else {
      skipped += 1
    }
  }
  for (const directory of directories) {
    try {
      if ((await readdir(directory)).length === 0) emptyDirectories += 1
    } catch {
      // Unreadable directory: not an empty one.
    }
  }
  lines.sort()
  return {
    kind: 'directory',
    sha256: sha256(Buffer.from(lines.join('\n'), 'utf8')),
    bytes,
    files,
    emptyDirectories,
    skipped,
  }
}

/**
 * List one directory for the settings page's browse dialog.
 *
 * @param {string} home
 * @param {string} rel - home-relative directory; empty means the home itself.
 * @returns {Promise<{ path: string, crumbs: Array<{ path: string }>, entries: Array<{
 *   name: string, path: string, kind: 'file' | 'directory', size: number, hidden: boolean }> }>}
 * @throws {DataPathError} when the path escapes the home or is not a directory.
 */
export async function listDirectory(home, rel = '') {
  const normalized = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (normalized.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw new DataPathError('invalid-path', 'the path is not a plain relative path')
  }
  const absolute = dataAbsPath(home, normalized)
  let info
  try {
    info = await lstat(absolute)
  } catch (error) {
    if (error.code === 'ENOENT') throw new DataPathError('missing', `"${normalized}" does not exist`)
    throw new DataPathError('not-a-directory', `"${normalized}" cannot be read`)
  }
  if (!info.isDirectory()) throw new DataPathError('not-a-directory', `"${normalized}" is not a directory`)

  const crumbs = [{ path: '' }]
  const segments = normalized.split('/').filter(Boolean)
  for (let index = 0; index < segments.length; index += 1) {
    crumbs.push({ path: segments.slice(0, index + 1).join('/') })
  }

  const entries = []
  let directoryEntries
  try {
    directoryEntries = await readdir(absolute, { withFileTypes: true })
  } catch {
    throw new DataPathError('not-a-directory', `"${normalized}" cannot be read`)
  }
  for (const entry of directoryEntries) {
    if (entry.isSymbolicLink()) continue
    const entryRel = normalized.length === 0 ? entry.name : `${normalized}/${entry.name}`
    if (entry.isDirectory()) {
      entries.push({ name: entry.name, path: entryRel, kind: 'directory', size: 0, hidden: entry.name.startsWith('.') })
    } else if (entry.isFile()) {
      let size
      try {
        size = (await lstat(path.join(absolute, entry.name))).size
      } catch {
        size = 0
      }
      entries.push({ name: entry.name, path: entryRel, kind: 'file', size, hidden: entry.name.startsWith('.') })
    }
  }
  entries.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  })
  return { path: normalized, crumbs, entries }
}

/**
 * Copy one path into the sync worktree, replacing whatever is there.
 *
 * @param {string} sourceAbs
 * @param {string} targetAbs
 * @returns {Promise<{ kind: 'file' | 'directory', files: number, skipped: number }>}
 */
export async function copyPathTo(sourceAbs, targetAbs) {
  const info = await lstatOrUndefined(sourceAbs)
  if (info === undefined) throw new DataPathError('missing', `${sourceAbs} does not exist`)
  if (info.isFile()) {
    await mkdir(path.dirname(targetAbs), { recursive: true })
    await rm(targetAbs, { recursive: true, force: true })
    await copyFile(sourceAbs, targetAbs)
    return { kind: 'file', files: 1, skipped: 0 }
  }
  if (!info.isDirectory()) throw new DataPathError('unsupported', `${sourceAbs} is not a file or directory`)

  await rm(targetAbs, { recursive: true, force: true })
  await mkdir(targetAbs, { recursive: true })
  let files = 0
  let skipped = 0
  for await (const entry of walkTree(sourceAbs)) {
    const destination = path.join(targetAbs, ...entry.rel.split('/'))
    if (entry.kind === 'directory') {
      await mkdir(destination, { recursive: true })
    } else if (entry.kind === 'file') {
      await mkdir(path.dirname(destination), { recursive: true })
      await copyFile(entry.abs, destination)
      files += 1
    } else {
      skipped += 1
    }
  }
  return { kind: 'directory', files, skipped }
}

/** @param {string} target @param {Buffer} content */
async function writeFileAtomic(target, content) {
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, content)
  await rename(temporary, target)
  await chmod(target, 0o600)
}

/**
 * Write one stored path back into the home.
 *
 * A file is replaced wholesale. A directory is mirrored: files the snapshot
 * carries are written, files it does not carry are removed, and its empty
 * directories follow the same rule. The directory itself is never removed here
 * — the caller decides what to do when the snapshot has no entry at all.
 *
 * @param {string} fromAbs - copy inside the sync worktree.
 * @param {string} toAbs - target inside the home.
 * @param {'file' | 'directory'} [_kind] - the recorded kind, kept for callers that log it.
 * @returns {Promise<{ written: number, removed: number }>}
 */
export async function restorePath(fromAbs, toAbs, _kind) {
  const info = await lstatOrUndefined(fromAbs)
  if (info === undefined) throw new DataPathError('missing', `the snapshot does not carry ${fromAbs}`)

  if (info.isFile()) {
    const current = await lstatOrUndefined(toAbs)
    if (current?.isDirectory()) await rm(toAbs, { recursive: true, force: true })
    await writeFileAtomic(toAbs, await readFile(fromAbs))
    return { written: 1, removed: 0 }
  }
  if (!info.isDirectory()) throw new DataPathError('unsupported', `the snapshot entry ${fromAbs} is not a file or directory`)

  const wantedFiles = new Set()
  const wantedDirectories = new Set([''])
  for await (const entry of walkTree(fromAbs)) {
    const destination = path.join(toAbs, ...entry.rel.split('/'))
    if (entry.kind === 'directory') {
      wantedDirectories.add(entry.rel)
      await mkdir(destination, { recursive: true })
    } else if (entry.kind === 'file') {
      wantedFiles.add(entry.rel)
      await writeFileAtomic(destination, await readFile(entry.abs))
    }
  }
  await mkdir(toAbs, { recursive: true })
  await chmod(toAbs, 0o700)

  let removed = 0
  const localDirectories = []
  for await (const entry of walkTree(toAbs)) {
    if (entry.kind === 'file') {
      if (!wantedFiles.has(entry.rel)) {
        await rm(entry.abs, { force: true })
        removed += 1
      }
    } else if (entry.kind === 'directory') {
      localDirectories.push(entry.rel)
      await chmod(entry.abs, 0o700)
    }
  }
  localDirectories.sort((left, right) => right.length - left.length)
  for (const rel of localDirectories) {
    if (wantedDirectories.has(rel)) continue
    const directory = path.join(toAbs, ...rel.split('/'))
    try {
      if ((await readdir(directory)).length === 0) {
        await rm(directory, { recursive: true, force: true })
        removed += 1
      }
    } catch {
      // A directory that already vanished needs no cleanup.
    }
  }
  return { written: wantedFiles.size, removed }
}

/**
 * Collect the text files of one path for the credential scan.
 *
 * Bounded on purpose: a data directory can hold thousands of files, and the
 * scan runs before every upload.
 *
 * @param {string} absolute
 * @returns {Promise<{ files: Array<{ rel: string, text: string }>, skipped: number }>}
 */
export async function collectTextFiles(absolute) {
  const info = await lstatOrUndefined(absolute)
  if (info === undefined) return { files: [], skipped: 0 }
  if (info.isFile()) {
    if (info.size > 512 * 1024) return { files: [], skipped: 1 }
    const bytes = await readFile(absolute)
    const text = decodeText(bytes)
    return text === undefined ? { files: [], skipped: 1 } : { files: [{ rel: path.basename(absolute), text }], skipped: 0 }
  }

  const files = []
  let skipped = 0
  for await (const entry of walkTree(absolute)) {
    if (entry.kind !== 'file') continue
    if (files.length >= MAX_SCAN_FILES) {
      skipped += 1
      continue
    }
    try {
      const stat = await lstat(entry.abs)
      if (stat.size > 512 * 1024) {
        skipped += 1
        continue
      }
      const text = decodeText(await readFile(entry.abs))
      if (text === undefined) {
        skipped += 1
        continue
      }
      files.push({ rel: entry.rel, text })
    } catch {
      skipped += 1
    }
  }
  return { files, skipped }
}

/** @param {Buffer} bytes */
function decodeText(bytes) {
  if (bytes.includes(0)) return undefined
  const text = bytes.toString('utf8')
  return text.includes('\uFFFD') ? undefined : text
}

/**
 * Warning identifiers for one path. The client translates them.
 *
 * @param {string} rel
 * @returns {string[]}
 */
export function warningsFor(rel) {
  return WARNING_RULES.filter((rule) => rule.test(rel)).map((rule) => rule.id)
}

/**
 * Package names a profile manifest installs: its dependencies and its bundles.
 *
 * The manifest is the profile's own `package.json`; a missing or malformed one
 * installs nothing, so only DSH's own entries are recommended.
 *
 * @param {unknown} manifest - the parsed profile `package.json`
 * @returns {Set<string>}
 */
export function installedPackages(manifest) {
  const names = new Set()
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return names
  const dependencies = /** @type {any} */ (manifest).dependencies
  if (dependencies !== null && typeof dependencies === 'object' && !Array.isArray(dependencies)) {
    for (const name of Object.keys(dependencies)) names.add(name)
  }
  const bundles = /** @type {any} */ (manifest).dsh?.profile?.bundles
  if (Array.isArray(bundles)) {
    for (const name of bundles) if (typeof name === 'string') names.add(name)
  }
  return names
}

/**
 * The recommended list, with what each entry currently looks like on this device.
 *
 * An entry owned by a plugin appears only while that plugin is installed, so
 * the page never recommends data for a plugin this profile does not have.
 *
 * @param {string} home
 * @param {string} profileName - directory name of the running profile; the
 *   `{profile}` placeholder in a recommended path resolves to it
 * @param {Iterable<string>} [installed] - package names installed in the profile
 * @returns {Promise<Array<{ id: string, path: string, exists: boolean, kind?: string,
 *   bytes?: number, files?: number, warnings: string[] }>>}
 */
export async function describeKnownDataPaths(home, profileName, installed = []) {
  const present = new Set(installed)
  const rows = []
  for (const entry of KNOWN_DATA_PATHS) {
    if (entry.plugins !== undefined && !entry.plugins.some((name) => present.has(name))) continue
    const path = entry.path.replaceAll('{profile}', profileName)
    let summary
    try {
      summary = await describePath(dataAbsPath(home, path))
    } catch {
      summary = { exists: false }
    }
    rows.push({ id: entry.id, path, warnings: warningsFor(path), ...summary })
  }
  return rows
}
