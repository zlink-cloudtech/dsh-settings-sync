/**
 * Plugin compatibility for a configuration snapshot.
 *
 * DSH refuses to load a plugin whose `engines.dsh` range (or, without one, whose
 * DSH peer ranges) rejects the running version. A snapshot that another device
 * uploaded can name versions this device's DSH does not accept, so the engine
 * checks the snapshot's recorded plugin requirements before applying it and
 * reports the result for every version in the history.
 *
 * This module is plain data: it never imports a DSH package and never reads the
 * filesystem. The caller supplies the recorded plugin rows and the runtime facts.
 */
import { satisfies } from './semver.js'

/** Layout version of one `compatibility` section in the repository manifest. */
export const COMPATIBILITY_VERSION = 2

const BUNDLE_PLATFORMS = new Set([
  'aix', 'android', 'darwin', 'freebsd', 'haiku', 'linux', 'openbsd', 'sunos', 'win32', 'cygwin', 'netbsd', 'wsl',
])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validBundlePlatforms(platforms) {
  return Array.isArray(platforms) && platforms.length > 0 && platforms.every((platform) => BUNDLE_PLATFORMS.has(platform))
}

/** Peer package names DSH compares against its own runtime version. */
function isDshPeer(name) {
  return name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
}

/** Peer ranges that mean "whatever this profile installs". */
function isWorkspaceRange(range) {
  return range === 'workspace:^' || range === 'workspace:~' || range === 'workspace:*'
}

/**
 * Extract the requirements DSH would evaluate from one installed plugin manifest.
 *
 * Only the fields that decide compatibility are kept: the whole manifest would
 * put package scripts and prose into every commit for no benefit.
 *
 * @param {Record<string, any>} manifest - parsed plugin `package.json`.
 * @param {Record<string, any>} [extra] - identity and snapshot facts to add.
 * @returns {Record<string, any>}
 */
export function describePlugin(manifest, extra = {}) {
  const engines = isObject(manifest?.engines) ? manifest.engines : {}
  const peers = isObject(manifest?.peerDependencies) ? manifest.peerDependencies : {}
  /** @type {Record<string, string>} */
  const peerDsh = {}
  let malformed
  const hasEnginesDsh = typeof engines.dsh === 'string'
  if (!hasEnginesDsh) {
    for (const [name, range] of Object.entries(peers)) {
      if (typeof range !== 'string') {
        malformed = `peerDependencies[${JSON.stringify(name)}] must be a string`
        continue
      }
      if (isDshPeer(name)) peerDsh[name] = range
    }
  }
  if (Object.hasOwn(engines, 'dsh') && !hasEnginesDsh) {
    malformed = 'engines.dsh must be a string'
  }
  if (manifest?.engines !== undefined && !isObject(manifest.engines)) malformed = 'engines must be an object'
  if (!hasEnginesDsh && manifest?.peerDependencies !== undefined && !isObject(manifest.peerDependencies)) {
    malformed ??= 'peerDependencies must be an object'
  }
  const platforms = manifest?.dsh?.bundle?.platforms
  if (platforms !== undefined && !validBundlePlatforms(platforms)) {
    malformed ??= 'dsh.bundle.platforms must be a nonempty list of Node platform names or wsl'
  }
  return {
    name: typeof manifest?.name === 'string' ? manifest.name : extra.name,
    ...(typeof manifest?.version === 'string' ? { version: manifest.version } : {}),
    ...(hasEnginesDsh ? { enginesDsh: engines.dsh } : {}),
    ...(Object.keys(peerDsh).length > 0 ? { peerDsh } : {}),
    ...(malformed === undefined ? {} : { malformed }),
    ...(Array.isArray(manifest?.os) ? { os: manifest.os.filter((value) => typeof value === 'string') } : {}),
    ...(Array.isArray(manifest?.cpu) ? { cpu: manifest.cpu.filter((value) => typeof value === 'string') } : {}),
    ...(validBundlePlatforms(platforms) ? { platforms } : {}),
    ...extra,
  }
}

/**
 * Whether a platform list (`os` or `cpu`) accepts one value.
 *
 * npm allows negated entries such as `!win32`; a list with only negations
 * accepts everything the list does not exclude.
 *
 * @param {unknown} list
 * @param {string | undefined} value
 * @returns {boolean}
 */
export function matchesPlatform(list, value) {
  if (!Array.isArray(list) || list.length === 0) return true
  if (typeof value !== 'string' || value === '') return false
  const allowed = list.filter((entry) => typeof entry === 'string' && !entry.startsWith('!'))
  const denied = list
    .filter((entry) => typeof entry === 'string' && entry.startsWith('!'))
    .map((entry) => entry.slice(1))
  if (denied.includes(value)) return false
  return allowed.length === 0 || allowed.includes(value)
}

/**
 * Evaluate one plugin row against the runtime.
 *
 * @param {Record<string, any>} plugin
 * @param {{ version?: string, platform?: string, arch?: string, wsl?: boolean }} runtime
 * @param {Record<string, readonly string[]>} exemptions - exact `name@version` grants.
 * @returns {{ reasons: Array<Record<string, any>>, unresolved?: string }}
 */
function evaluatePlugin(plugin, runtime, exemptions) {
  const name = String(plugin?.name ?? 'unknown')
  const version = typeof plugin?.version === 'string' ? plugin.version : undefined
  const key = plugin?.dependency ?? name
  if (plugin?.sourceUnavailable === true) {
    return { reasons: [{
      kind: 'source',
      plugin: name,
      ...(version === undefined ? {} : { version }),
      requirement: 'local dependency',
      detail: `${key} points to a local dependency this device cannot use`,
    }] }
  }
  if (version === undefined || plugin?.missing === true || plugin?.versionMismatch === true || plugin?.unresolvable === true) {
    return { reasons: [], unresolved: key }
  }

  const reasons = []
  const identity = `${name}@${version}`
  if (typeof plugin?.malformed === 'string') {
    return {
      reasons: [{
        kind: 'malformed',
        plugin: name,
        version,
        detail: `${identity}: ${plugin.malformed}`,
      }],
    }
  }
  const exempted = typeof runtime.version === 'string'
    && Array.isArray(exemptions[identity]) && exemptions[identity].includes(runtime.version)

  if (!exempted) {
    if (plugin?.enginesDsh !== undefined) {
      const range = plugin.enginesDsh
      if (typeof range !== 'string' || !satisfies(runtime.version, range)) {
        reasons.push({
          kind: 'version',
          plugin: name,
          version,
          requirement: 'engines.dsh',
          range: typeof range === 'string' ? range : String(range),
          runtimeVersion: runtime.version,
          detail: `${identity} requires engines.dsh ${String(range)}; this DSH runs ${String(runtime.version)}`,
        })
      }
    } else if (plugin?.peerDsh !== null && typeof plugin.peerDsh === 'object') {
      for (const [requirement, range] of Object.entries(plugin.peerDsh)) {
        const wanted = typeof range === 'string' && isWorkspaceRange(range) ? runtime.version : range
        if (typeof wanted !== 'string' || !satisfies(runtime.version, wanted)) {
          reasons.push({
            kind: 'version',
            plugin: name,
            version,
            requirement,
            range: typeof range === 'string' ? range : String(range),
            runtimeVersion: runtime.version,
            detail: `${identity} requires ${requirement} ${String(range)}; this DSH runs ${String(runtime.version)}`,
          })
        }
      }
    }
  }

  if (!matchesPlatform(plugin?.os, runtime.platform)) {
    reasons.push({
      kind: 'platform',
      plugin: name,
      version,
      requirement: 'os',
      range: Array.isArray(plugin.os) ? plugin.os.join(', ') : String(plugin.os),
      platform: runtime.platform,
      detail: `${identity} supports os ${Array.isArray(plugin.os) ? plugin.os.join(', ') : String(plugin.os)}; this device is ${String(runtime.platform)}`,
    })
  }
  if (!matchesPlatform(plugin?.cpu, runtime.arch)) {
    reasons.push({
      kind: 'platform',
      plugin: name,
      version,
      requirement: 'cpu',
      range: Array.isArray(plugin.cpu) ? plugin.cpu.join(', ') : String(plugin.cpu),
      platform: runtime.arch,
      detail: `${identity} supports cpu ${Array.isArray(plugin.cpu) ? plugin.cpu.join(', ') : String(plugin.cpu)}; this device is ${String(runtime.arch)}`,
    })
  }
  if (validBundlePlatforms(plugin?.platforms) && !plugin.platforms.includes(runtime.platform)
    && !(runtime.platform === 'linux' && runtime.wsl === true && plugin.platforms.includes('wsl'))) {
    const platforms = plugin.platforms.join(', ')
    reasons.push({
      kind: 'platform',
      plugin: name,
      version,
      requirement: 'dsh.bundle.platforms',
      range: platforms,
      platform: runtime.platform,
      detail: `${identity} supports DSH Hosts ${platforms}. This DSH Host runs on ${String(runtime.platform)}`,
    })
  }

  return { reasons }
}

/**
 * Build the compatibility verdict for a list of recorded plugins.
 *
 * @param {Array<Record<string, any>>} plugins
 * @param {{ version?: string, platform?: string, arch?: string }} runtime
 * @param {Record<string, readonly string[]>} exemptions
 * @param {string} source
 * @returns {Record<string, any>}
 */
function evaluatePlugins(plugins, runtime, exemptions, source) {
  const reasons = []
  const unresolved = []
  let checked = 0
  for (const plugin of plugins) {
    checked += 1
    const result = evaluatePlugin(plugin, runtime, exemptions)
    reasons.push(...result.reasons)
    if (result.unresolved !== undefined) unresolved.push(result.unresolved)
  }
  const base = {
    status: reasons.length > 0 ? 'conflict' : unresolved.length > 0 ? 'unknown' : 'ok',
    source,
    runtimeVersion: typeof runtime.version === 'string' ? runtime.version : null,
    platform: runtime.platform,
    arch: runtime.arch,
    ...(runtime.wsl === true ? { wsl: true } : {}),
    plugins: checked,
    reasons,
    unresolved,
  }
  return base
}

/**
 * An unverifiable verdict, with the reason the page may explain.
 *
 * @param {{ version?: string, platform?: string, arch?: string }} runtime
 * @param {string} source
 * @param {string} message
 * @param {number} [plugins]
 * @returns {Record<string, any>}
 */
function unknownVerdict(runtime, source, message, plugins = 0) {
  return {
    status: 'unknown',
    source,
    runtimeVersion: typeof runtime.version === 'string' ? runtime.version : null,
    platform: runtime.platform,
    arch: runtime.arch,
    ...(runtime.wsl === true ? { wsl: true } : {}),
    plugins,
    reasons: [],
    unresolved: [],
    message,
  }
}

/**
 * Evaluate a snapshot's recorded `compatibility` section.
 *
 * @param {Record<string, any>} record - the manifest section written at upload.
 * @param {{ version?: string, platform?: string, arch?: string }} runtime
 * @param {Record<string, readonly string[]>} [exemptions]
 * @returns {Record<string, any>}
 */
export function evaluateRecorded(record, runtime, exemptions = {}, { source = 'recorded', details = false } = {}) {
  function unknown(message, requirements = []) {
    const verdict = unknownVerdict(runtime, source, message, requirements.length)
    return details ? { ...verdict, requirements } : verdict
  }
  if (record === null || typeof record !== 'object' || !Array.isArray(record.plugins)) {
    return unknown('the version carries no plugin compatibility records')
  }
  if (record.schemaVersion !== undefined && record.schemaVersion !== 1 && record.schemaVersion !== COMPATIBILITY_VERSION) {
    return unknown(`the version records compatibility schema ${String(record.schemaVersion)}, which this plugin does not understand`, record.plugins)
  }
  if (typeof runtime.version !== 'string' || runtime.version.trim() === '') {
    return unknown('the running DSH version is unknown', record.plugins)
  }
  const verdict = evaluatePlugins(record.plugins, runtime, exemptions, source)
  return details ? { ...verdict, requirements: record.plugins } : verdict
}
