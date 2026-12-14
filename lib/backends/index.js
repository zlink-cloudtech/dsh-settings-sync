/**
 * Synchronisation backends: the transport that moves a snapshot between this
 * device and a remote, plus the helpers both backends share.
 *
 * The engine owns what a snapshot *is* (the four configuration files, the
 * plugin data paths, the manifest, anchors, backups, three-way merges). A
 * backend owns *where it is stored*: a git branch, or a WebDAV collection.
 * The local mirror that the engine works on stays a git repository in both
 * cases — it is the local version store, not the remote.
 */

/** Backend ids this build understands. */
export const BACKEND_IDS = Object.freeze(['git', 'webdav'])

/**
 * One backend failure worth showing to a person.
 *
 * `blocked` is the machine-readable class the page turns into its own wording;
 * `message` is already sanitised (no credentials, no userinfo URLs).
 */
export class BackendError extends Error {
  /**
   * @param {string} message
   * @param {{ blocked?: string, status?: number, cause?: unknown }} [details]
   */
  constructor(message, details = {}) {
    super(message)
    this.name = 'BackendError'
    this.blocked = details.blocked ?? 'backend'
    if (details.status !== undefined) this.status = details.status
    if (details.cause !== undefined) this.cause = details.cause
  }
}

/** @param {unknown} value @returns {'git' | 'webdav'} */
export function normalizeBackend(value) {
  return value === 'webdav' ? 'webdav' : 'git'
}

/**
 * What one backend can do, so the engine and the page can degrade instead of
 * pretending.
 *
 * @param {'git' | 'webdav'} backend
 * @returns {{ remoteHistory: boolean, localHistory: boolean, aheadBehind: boolean, remoteEnvironments: boolean, atomicPublish: boolean }}
 */
export function backendCapabilities(backend) {
  return backend === 'webdav'
    ? Object.freeze({
        // A WebDAV collection holds the current snapshot only; the local mirror
        // still keeps this device's own versions.
        remoteHistory: false,
        localHistory: true,
        aheadBehind: false,
        remoteEnvironments: true,
        atomicPublish: false,
      })
    : Object.freeze({
        remoteHistory: true,
        localHistory: true,
        aheadBehind: true,
        remoteEnvironments: true,
        atomicPublish: true,
      })
}

/** The stable English name used in diagnostics; the page has its own wording. */
export function backendName(backend) {
  return backend === 'webdav' ? 'WebDAV' : 'git'
}

/**
 * Strip userinfo and trailing slashes from a URL-shaped setting.
 *
 * A person may paste `https://user:pass@host/dir`; the password belongs in the
 * credential field, never in the address that gets echoed back or written to a
 * report.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeUrl(raw) {
  let text = String(raw ?? '').trim()
  if (text === '') return ''
  try {
    const parsed = new URL(text)
    parsed.username = ''
    parsed.password = ''
    text = parsed.toString()
  } catch {
    // Not a URL yet: leave the text alone so validation can explain it.
  }
  return text.replace(/\/+$/, '')
}

/**
 * Validate a WebDAV base address.
 *
 * @param {unknown} raw
 * @returns {string} the sanitised address, or an empty string when none was given
 * @throws {Error} when it is not an absolute http(s) URL
 */
export function validateWebdavUrl(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return ''
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    throw new Error('the WebDAV address must be an absolute http(s) URL, for example https://dav.example.com/dsh')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('the WebDAV address must start with http:// or https://')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('put the WebDAV user name and password in their own fields, not in the address')
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error('the WebDAV address must not carry a query string or fragment')
  }
  return sanitizeUrl(text)
}

/**
 * Remove anything that looks like a credential from text that may be logged,
 * shown in a page, or copied into an issue.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic <redacted>')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>')
    .replace(/(password|passwd|secret|token)(\s*[=:]\s*)[^\s&,;]+/gi, '$1$2<redacted>')
    .replace(/\/\/[^/@\s]+:[^/@\s]+@/g, '//<redacted>@')
}

/**
 * The remote target as a person should see it: never a password, never a
 * userinfo URL.
 *
 * @param {{ backend: 'git' | 'webdav', repoUrl?: string, webdavUrl?: string }} config
 * @param {string} branch
 * @returns {string}
 */
export function displayTarget(config, branch) {
  if (normalizeBackend(config.backend) === 'webdav') {
    const base = sanitizeUrl(config.webdavUrl)
    if (base === '') return ''
    return `${base}/${branch}`
  }
  const text = String(config.repoUrl ?? '').trim()
  if (text === '') return ''
  // A URL can carry `user:password@`; an scp-like `git@host:path` has no
  // userinfo to strip and must be shown as written.
  try {
    const parsed = new URL(text)
    return parsed.username === '' && parsed.password === '' ? text : sanitizeUrl(text)
  } catch {
    return text
  }
}

/**
 * Whether this configuration names a remote at all.
 *
 * @param {{ backend?: string, repoUrl?: string, webdavUrl?: string }} config
 * @returns {boolean}
 */
export function remoteConfigured(config) {
  if (normalizeBackend(config?.backend) === 'webdav') {
    return String(config?.webdavUrl ?? '').trim() !== ''
  }
  return String(config?.repoUrl ?? '').trim() !== ''
}

/**
 * The configuration as the page may see it: the same fields, with the WebDAV
 * password replaced by a flag.
 *
 * @param {Record<string, any>} config
 * @returns {Record<string, any>}
 */
export function publicConfig(config) {
  const { webdavPassword, ...rest } = config ?? {}
  return { ...rest, webdavPasswordSet: String(webdavPassword ?? '') !== '' }
}
