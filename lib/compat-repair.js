/**
 * Repair choices for a snapshot whose plugins this DSH rejects, and the local
 * package edits a chosen repair makes.
 *
 * Everything here is plain data plus a read-only registry lookup: it never
 * writes a file, never imports a DSH package and never runs a package manager.
 * The engine applies the edited copies through its normal backup-first path.
 */
import { COMPATIBILITY_VERSION, describePlugin, evaluateRecorded } from './compat.js'
import { compareVersions, parseVersion } from './semver.js'

/** Manifest fields DSH reads direct dependencies from. */
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies']

/** An npm package name, as a dependency key may spell it. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/

/** A registry version or range, as opposed to a link, file, git or alias source. */
const PLAIN_VERSION = /^[v=]?[0-9xX*^~<>=]/

/** Candidate releases examined per package; each costs one registry read. */
const CANDIDATE_LIMIT = 8

/** Packages one repair offers choices for. */
const PACKAGE_LIMIT = 12

/** Newest-first order of two version strings already known to parse. */
const newestFirst = (left, right) => compareVersions(parseVersion(right), parseVersion(left))

/** Whether a set of plugin rows passes every check on one runtime. */
function isCompatible(plugins, runtime) {
  return evaluateRecorded({ schemaVersion: COMPATIBILITY_VERSION, plugins }, runtime).status === 'ok'
}

/**
 * Releases to try instead of `installed`: the same major line first, then
 * newest first, so a replacement stays as close to the snapshot as possible.
 *
 * @param {unknown[]} versions
 * @param {string | undefined} installed
 * @returns {string[]}
 */
export function replacementOrder(versions, installed) {
  const current = parseVersion(installed)
  const sameMajor = (version) => Number(current !== undefined && parseVersion(version)?.major === current.major)
  return versions
    .filter((version) => typeof version === 'string' && version !== installed && parseVersion(version) !== undefined)
    .sort((left, right) => sameMajor(right) - sameMajor(left) || newestFirst(left, right))
}

/**
 * The first release of one package that this DSH accepts.
 *
 * A selected bundle must stay a bundle, so a candidate without a bundle
 * declaration is skipped: swapping it in would silently drop the layer.
 */
async function replacementVersion(registry, row, runtime, selectedBundle) {
  const versions = await registry.versions(row.name)
  const ordered = replacementOrder(Array.isArray(versions) ? versions : [], row.version)
  // DSH's own packages are released in lockstep with it, so the release that
  // shares the running version is the likeliest match and is tried first.
  const candidates = [...new Set([...(ordered.includes(runtime.version) ? [runtime.version] : []), ...ordered])].slice(0, CANDIDATE_LIMIT)
  const manifests = await Promise.all(candidates.map((version) => registry.manifest(row.name, version)))
  return candidates.find((version, index) => {
    const manifest = manifests[index]
    if (manifest?.name !== row.name || manifest.version !== version) return false
    if (selectedBundle && manifest.dsh?.bundle?.patch === undefined) return false
    return isCompatible([describePlugin(manifest)], runtime)
  })
}

/**
 * A released DSH version every known version requirement of the snapshot accepts.
 *
 * Only offered when the version facts are complete: an unresolved row or a
 * component list that could not be read means no release can be promised.
 * A platform or local-source problem is independent of the DSH version, so
 * its packages are left out of the search and reported as `remaining`: they
 * still need their own repair after the switch.
 */
async function compatibleRuntime(registry, compatibility, requirements, runtime) {
  if (!runtime.version || (compatibility.unresolved ?? []).length > 0) return undefined
  const reasons = compatibility.reasons ?? []
  if (!reasons.some((reason) => reason.kind === 'version')) return undefined
  if (requirements.some((row) => row.componentsUnresolved === true)) return undefined
  const remaining = [...new Set(reasons.filter((reason) => reason.kind !== 'version').map((reason) => reason.plugin))]
  const judged = requirements.filter((row) => !remaining.includes(row.name))
  const released = await registry.versions('@deepseek-ai/dsh')
  const ordered = (Array.isArray(released) ? released : [])
    .filter((version) => typeof version === 'string' && version !== runtime.version && parseVersion(version) !== undefined)
    .sort(newestFirst)
  const version = ordered.find((candidate) => isCompatible(judged, { ...runtime, version: candidate }))
  return version === undefined ? undefined : { version, remaining }
}

/**
 * The repair choices for one conflicting snapshot.
 *
 * Each refused plugin is traced to the direct dependency that brings it in
 * (a bundle component to its owning bundle). Per package the choices are:
 * `replace` with the nearest release this DSH accepts, `remove` it from this
 * device's copy of the configuration, and — for a pure version mismatch when
 * the Host can grant one — `exempt`, DSH's own exact-version risk acceptance.
 * `runtime` names a DSH release that would accept everything as it is.
 *
 * @param {Record<string, any>} packageJson - the snapshot's package.json.
 * @param {string} patch - the snapshot's cordis.patch.yml.
 * @param {Record<string, any>} compatibility - its verdict, with `requirements`.
 * @param {Record<string, any>} runtime
 * @param {{ versions: (name: string) => Promise<string[] | undefined>, manifest: (name: string, version: string) => Promise<Record<string, any> | undefined> }} registry
 * @param {(patch: string, names: Set<string>) => string | null} removeRows
 * @param {boolean} [canExempt]
 */
export async function repairOptions(packageJson, patch, compatibility, runtime, registry, removeRows, canExempt = false) {
  const requirements = Array.isArray(compatibility.requirements) ? compatibility.requirements : []
  const direct = Object.assign({}, ...DEPENDENCY_FIELDS.map((field) => packageJson?.[field] ?? {}))
  /** @type {Map<string, { version: string | undefined, issues: Array<{ name: string, version?: string, kind: string }> }>} */
  const affected = new Map()
  for (const reason of compatibility.reasons ?? []) {
    const owners = requirements.filter((row) => row.name === reason.plugin && (reason.version === undefined || row.version === reason.version))
    const names = owners.length > 0 ? owners.map((row) => row.owner ?? row.dependency ?? row.name) : [reason.plugin]
    for (const name of new Set(names)) {
      const direct = requirements.find((row) => row.dependency === name && row.component !== true)
      const entry = affected.get(name) ?? { version: direct?.version ?? reason.version, issues: [] }
      const issue = { name: reason.plugin, ...(reason.version === undefined ? {} : { version: reason.version }), kind: reason.kind }
      // Two unmet peers of one plugin are one problem to repair.
      if (!entry.issues.some((known) => known.name === issue.name && known.version === issue.version && known.kind === issue.kind)) entry.issues.push(issue)
      affected.set(name, entry)
    }
  }
  const bundles = packageJson?.dsh?.profile?.bundles
  const packages = await Promise.all([...affected].slice(0, PACKAGE_LIMIT).map(async ([name, { version, issues }]) => {
    const choices = []
    const listed = PACKAGE_NAME.test(name) && Object.hasOwn(direct, name)
    const row = requirements.find((entry) => entry.dependency === name && entry.component !== true)
    // Only a registry version can be swapped for another release; a link,
    // file, git or alias specifier names a source this device cannot choose for.
    const swappable = listed && row?.name === name && typeof row?.version === 'string'
      && PLAIN_VERSION.test(String(direct[name]).trim())
      && issues.some((issue) => issue.kind !== 'source')
    if (swappable) {
      const replacement = await replacementVersion(registry, row, runtime, Array.isArray(bundles) && bundles.includes(name))
      if (replacement !== undefined) choices.push({ action: 'replace', version: replacement })
    }
    if (listed && removeRows(patch, new Set([name])) !== null) choices.push({ action: 'remove' })
    // An exemption covers only a version requirement of an exact release;
    // platform and source problems cannot be accepted away.
    if (canExempt && issues.every((issue) => issue.kind === 'version' && typeof issue.version === 'string')) {
      choices.push({ action: 'exempt' })
    }
    return { name, ...(version === undefined ? {} : { version }), issues, choices }
  }))
  const found = await compatibleRuntime(registry, compatibility, requirements, runtime)
  return { packages, ...(found === undefined ? {} : { runtime: found }) }
}

/**
 * Apply the chosen package edits to copies of the snapshot's files.
 *
 * `replace` pins the exact release, `remove` drops the dependency, its bundle
 * selection and the patch rows that load it. `exempt` changes no file. The
 * snapshot itself is never modified; the result is what this device writes.
 *
 * @param {Record<string, any>} packageJson - a copy the caller may hand over.
 * @param {string} patch
 * @param {Array<{ name: string, action: string, version?: string }>} choices
 * @param {(patch: string, names: Set<string>) => string | null} removeRows
 * @returns {{ packageJson: string, patch: string } | undefined} undefined when a removal would leave a reference behind.
 */
export function repairedProfile(packageJson, patch, choices, removeRows) {
  const removed = new Set()
  for (const { name, action, version } of choices) {
    if (action === 'exempt') continue
    for (const field of DEPENDENCY_FIELDS) {
      const deps = packageJson[field]
      if (deps === null || typeof deps !== 'object' || !Object.hasOwn(deps, name)) continue
      if (action === 'remove') delete deps[name]
      else deps[name] = version
    }
    if (action === 'remove') removed.add(name)
  }
  const bundles = packageJson.dsh?.profile?.bundles
  if (Array.isArray(bundles)) packageJson.dsh.profile.bundles = bundles.filter((name) => !removed.has(name))
  const content = removed.size === 0 ? patch : removeRows(patch, removed)
  if (content === null) return undefined
  return { packageJson: JSON.stringify(packageJson, null, 2) + '\n', patch: content }
}

/**
 * Packages a DSH install refused, read from its diagnostic.
 *
 * DSH prints one English sentence per refused package; the structured fields
 * let the page explain the refusal instead of showing a log tail.
 *
 * @param {string | undefined} log
 * @returns {Array<{ name: string, version: string, runtimeVersion: string, requirements: Record<string, string> }>}
 */
export function parseInstallRejection(log) {
  const found = new Map()
  const pattern = /Plugin (@?[^@\s]+)@(\S+) is incompatible with dsh (\S+?): requirements (\{[^}]*\})/g
  for (const match of String(log ?? '').matchAll(pattern)) {
    let requirements
    try {
      requirements = JSON.parse(match[4])
    } catch {
      requirements = {}
    }
    found.set(match[1] + '@' + match[2], { name: match[1], version: match[2], runtimeVersion: match[3], requirements })
  }
  return [...found.values()]
}

/** The package a top-level patch row loads, without a subpath. */
function rowPackage(text) {
  const own = /^(?:-\s+|\s{2})name:\s*['"]?([^'"\s#]+)/m.exec(text)
  if (own === null) return undefined
  const parts = own[1].split('/')
  return parts.slice(0, own[1].startsWith('@') ? 2 : 1).join('/')
}

/**
 * Drop the top-level patch rows that load one of `names`.
 *
 * Only a row whose own `name` is the package is removed. Any other mention of
 * the package (a nested row inside a group, a config value) means removing the
 * dependency would leave a dangling reference, so the edit is refused with
 * null and the page does not offer removal.
 *
 * @param {string | undefined} patch
 * @param {Set<string>} names
 * @param {(text: string) => { preamble: string, rows: Array<{ text: string }> }} parse
 * @returns {string | null}
 */
export function removePatchRows(patch, names, parse) {
  if (typeof patch !== 'string' || patch.trim() === '') return patch ?? ''
  const { preamble, rows } = parse(patch)
  const kept = rows.filter((row) => !names.has(rowPackage(row.text) ?? ''))
  for (const row of kept) {
    for (const name of names) {
      if (row.text.includes(name)) return null
    }
  }
  if (kept.length === rows.length) return patch
  const body = kept.map((row) => row.text).join('\n')
  return preamble + (body === '' ? '' : body + '\n')
}
