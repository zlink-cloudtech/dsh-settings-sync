/**
 * The offline archive layout, and the rules that decide whether one may be
 * applied.
 *
 * An archive is one device's snapshot in a zip: a format marker, the same
 * manifest the git and WebDAV backends publish, and the profile subtree under
 * `profiles/<profile>/`. This module is pure — it reads the entries a zip
 * reader produced and either returns a description the engine can stage and
 * apply, or throws {@link ArchiveError} — so the whole validation lives in one
 * place and never needs a profile, a repository or a network.
 */
import { createHash } from 'node:crypto'

/** The marker that proves the zip came from this plugin. */
export const ARCHIVE_FORMAT = 'dsh-settings-sync-archive'

/** The layout version this build writes and reads. */
export const ARCHIVE_VERSION = 1

/** A refused archive, with a stable reason. */
export class ArchiveError extends Error {
  /** @param {string} code @param {string} message @param {Record<string, unknown>} [details] */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ArchiveError'
    this.code = code
    Object.assign(this, details)
  }
}

/** @param {Uint8Array} bytes */
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Whether a data path is a plain home-relative path.
 *
 * The engine resolves it with `dataAbsPath` as well; this check keeps the
 * archive layer from describing a path that could escape the home even when it
 * is used without an engine.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function isSafeDataKey(key) {
  if (typeof key !== 'string' || key.length === 0) return false
  if (key.includes('\\') || key.startsWith('/') || /^[A-Za-z]:/.test(key)) return false
  for (const segment of key.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false
  }
  return true
}

/**
 * The marker document one export writes first.
 *
 * @param {object} input
 * @param {string} input.profile
 * @param {Record<string, any> | null | undefined} input.environment
 * @param {string} input.branch
 * @param {Array<{ name: string, directory: boolean, data: Buffer }>} input.entries - the snapshot entries, without the marker.
 * @param {Date} [input.at]
 * @returns {Record<string, any>}
 */
export function buildArchiveDocument({ profile, environment, branch, entries, at = new Date() }) {
  const files = entries.filter((entry) => entry.directory !== true)
  return {
    format: ARCHIVE_FORMAT,
    schemaVersion: ARCHIVE_VERSION,
    createdAt: at.toISOString(),
    profile,
    branch,
    environment: environment ?? null,
    entries: entries.length + 1,
    files: files.length,
    bytes: files.reduce((total, entry) => total + entry.data.length, 0),
  }
}

/**
 * The repo-relative prefix of this profile's snapshot inside an archive.
 *
 * @param {string} profile
 * @returns {string}
 */
export function archiveProfileRoot(profile) {
  return `profiles/${profile}/`
}

/**
 * Validate one archive and describe what it carries.
 *
 * @param {Array<{ name: string, directory: boolean, data: Buffer }>} entries
 * @param {{ profile: string }} options
 * @returns {{
 *   document: Record<string, any>,
 *   manifest: Record<string, any>,
 *   configFiles: Array<{ file: string, rel: string, sha256: string, bytes: number }>,
 *   dataPaths: Array<{ key: string, kind: 'file' | 'directory', sha256: string, bytes: number, files: number, emptyDirectories: number }>,
 *   entries: number,
 *   files: number,
 *   bytes: number,
 * }}
 * @throws {ArchiveError}
 */
export function validateArchive(entries, { profile }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ArchiveError('corrupt', 'the archive is empty')
  }
  /** @type {Map<string, { name: string, directory: boolean, data: Buffer }>} */
  const byName = new Map()
  for (const entry of entries) {
    if (byName.has(entry.name)) throw new ArchiveError('corrupt', 'the archive names one entry twice')
    byName.set(entry.name, entry)
  }
  const marker = byName.get('archive.json')
  if (marker === undefined || marker.directory === true) {
    throw new ArchiveError('not-archive', 'this is not a settings-sync archive: the format marker is missing')
  }
  const document = parseJson(marker.data, 'the archive marker')
  if (document.format !== ARCHIVE_FORMAT) {
    throw new ArchiveError('not-archive', 'this file was not written by the settings-sync archive export')
  }
  if (document.schemaVersion !== ARCHIVE_VERSION) {
    throw new ArchiveError(
      'unsupported-version',
      `this archive uses layout version ${String(document.schemaVersion)}; this plugin reads version ${ARCHIVE_VERSION}`,
    )
  }
  if (document.profile !== profile) {
    throw new ArchiveError(
      'foreign-profile',
      `the archive belongs to the profile "${String(document.profile)}", not "${profile}"`,
    )
  }
  const manifestEntry = byName.get('manifest.json')
  if (manifestEntry === undefined || manifestEntry.directory === true) {
    throw new ArchiveError('corrupt', 'the archive has no snapshot manifest')
  }
  const manifest = parseJson(manifestEntry.data, 'the archive manifest')
  if (manifest.profile !== profile) {
    throw new ArchiveError(
      'foreign-profile',
      `the manifest belongs to the profile "${String(manifest.profile)}", not "${profile}"`,
    )
  }
  if (manifest.files === null || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    throw new ArchiveError('corrupt', 'the archive manifest does not describe its files')
  }
  const data = manifest.data === null || typeof manifest.data !== 'object' || Array.isArray(manifest.data)
    ? {}
    : manifest.data

  const root = archiveProfileRoot(profile)
  for (const entry of entries) {
    if (entry.name === 'archive.json' || entry.name === 'manifest.json') continue
    if (!entry.name.startsWith(root)) {
      if (entry.name.startsWith('profiles/')) {
        throw new ArchiveError('foreign-profile', 'the archive also carries files for another profile')
      }
      throw new ArchiveError('corrupt', `the archive carries an unexpected entry "${entry.name}"`)
    }
  }

  const configFiles = []
  const listed = new Set()
  for (const [rel, record] of Object.entries(manifest.files)) {
    if (!rel.startsWith(root) || rel === root) {
      throw new ArchiveError('corrupt', `the manifest names a file outside this profile: "${rel}"`)
    }
    const entry = byName.get(rel)
    if (entry === undefined || entry.directory === true) {
      throw new ArchiveError('corrupt', `the archive is missing the file "${rel.slice(root.length)}"`)
    }
    if (record === null || typeof record !== 'object' || typeof record.sha256 !== 'string') {
      throw new ArchiveError('corrupt', `the manifest does not describe "${rel.slice(root.length)}" correctly`)
    }
    const actual = sha256(entry.data)
    // The snapshot manifest records the short digest the engine uses for its
    // anchors (the first 16 hex characters); a full digest is accepted too.
    if (!/^(?:[0-9a-f]{16}|[0-9a-f]{64})$/.test(record.sha256)) {
      throw new ArchiveError('corrupt', 'the manifest does not carry a usable digest for ' + rel.slice(root.length))
    }
    if (!actual.startsWith(record.sha256)) {
      throw new ArchiveError('corrupt', `the file "${rel.slice(root.length)}" does not match its manifest digest`)
    }
    if (typeof record.bytes === 'number' && record.bytes !== entry.data.length) {
      throw new ArchiveError('corrupt', `the file "${rel.slice(root.length)}" does not match its manifest size`)
    }
    listed.add(rel)
    configFiles.push({ file: rel.slice(root.length), rel, sha256: actual, bytes: entry.data.length })
  }
  if (configFiles.length === 0) {
    throw new ArchiveError('corrupt', 'the archive manifest names no configuration file')
  }

  // Every file under the profile root is either a manifest file or plugin
  // data. Anything else would be written to the profile without a description.
  const dataPrefix = `${root}data/`
  const keys = Object.keys(data).sort((left, right) => right.length - left.length)
  for (const entry of entries) {
    if (entry.directory === true || !entry.name.startsWith(root)) continue
    if (listed.has(entry.name)) continue
    if (!entry.name.startsWith(dataPrefix)) {
      throw new ArchiveError('corrupt', `the archive carries an undescribed file "${entry.name.slice(root.length)}"`)
    }
    if (!keys.some((key) => entry.name === `${dataPrefix}${key}` || entry.name.startsWith(`${dataPrefix}${key}/`))) {
      throw new ArchiveError('corrupt', `the archive carries a data path the manifest does not describe: "${entry.name.slice(dataPrefix.length)}"`)
    }
  }

  const dataPaths = []
  for (const [key, record] of Object.entries(data)) {
    if (!isSafeDataKey(key)) {
      throw new ArchiveError('corrupt', `the manifest names an unusable data path: "${key}"`)
    }
    const expectedKind = record?.kind === 'directory' ? 'directory' : 'file'
    const exact = `${dataPrefix}${key}`
    if (expectedKind === 'file') {
      const entry = byName.get(exact)
      if (entry === undefined || entry.directory === true) {
        throw new ArchiveError('corrupt', `the archive is missing the data path "${key}"`)
      }
      const digest = sha256(entry.data)
      if (typeof record.sha256 !== 'string' || digest !== record.sha256) {
        throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest digest`)
      }
      if (typeof record.bytes === 'number' && record.bytes !== entry.data.length) {
        throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest size`)
      }
      dataPaths.push({
        key,
        kind: 'file',
        sha256: digest,
        bytes: entry.data.length,
        files: 1,
        emptyDirectories: 0,
      })
      continue
    }
    const prefix = `${exact}/`
    const files = entries.filter((entry) => entry.directory !== true && entry.name.startsWith(prefix))
    const directories = entries.filter((entry) => entry.directory === true && entry.name.startsWith(prefix))
    const lines = files.map((entry) => `${entry.name.slice(prefix.length)}\u0000${sha256(entry.data)}`).sort()
    const bytes = files.reduce((total, entry) => total + entry.data.length, 0)
    const digest = sha256(Buffer.from(lines.join('\n'), 'utf8'))
    if (typeof record.sha256 !== 'string' || digest !== record.sha256) {
      throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest digest`)
    }
    if (typeof record.bytes === 'number' && record.bytes !== bytes) {
      throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest size`)
    }
    if (typeof record.files === 'number' && record.files !== files.length) {
      throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest file count`)
    }
    if (typeof record.emptyDirectories === 'number' && record.emptyDirectories !== directories.length) {
      throw new ArchiveError('corrupt', `the data path "${key}" does not match its manifest directory count`)
    }
    dataPaths.push({
      key,
      kind: 'directory',
      sha256: digest,
      bytes,
      files: files.length,
      emptyDirectories: directories.length,
    })
  }

  const files = entries.filter((entry) => entry.directory !== true && entry.name !== 'archive.json')
  const totalBytes = files.reduce((total, entry) => total + entry.data.length, 0)
  if (typeof document.entries === 'number' && document.entries !== entries.length) {
    throw new ArchiveError('corrupt', 'the archive marker does not match the number of entries')
  }
  if (typeof document.bytes === 'number' && document.bytes !== totalBytes) {
    throw new ArchiveError('corrupt', 'the archive marker does not match its uncompressed size')
  }
  if (typeof document.files === 'number' && document.files !== files.length) {
    throw new ArchiveError('corrupt', 'the archive marker does not match its file count')
  }

  return {
    document,
    manifest,
    configFiles,
    dataPaths,
    entries: entries.length,
    files: files.length,
    bytes: totalBytes,
  }
}

/**
 * Parse one JSON entry, refusing anything that is not an object.
 *
 * @param {Buffer} bytes
 * @param {string} label
 * @returns {Record<string, any>}
 */
function parseJson(bytes, label) {
  let parsed
  try {
    parsed = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ArchiveError('corrupt', `${label} is not valid JSON`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ArchiveError('corrupt', `${label} is not a JSON object`)
  }
  return parsed
}