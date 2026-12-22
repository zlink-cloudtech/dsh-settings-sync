/**
 * The sync engine: snapshot a profile's configuration into a git worktree,
 * reconcile with a remote, and write remote state back to the profile.
 *
 * Everything here is plain Node with no DSH imports, so the same code runs
 * under the Host plugin, under `node --test`, and from a one-off recovery
 * shell script when a machine has no working profile to load the plugin from.
 *
 * Direction semantics, chosen so behaviour is predictable:
 * - upload  (`push`): this device's edited files become the repository state;
 *   remote edits to files this device never touched are kept.
 * - download (`pull`): the repository state becomes this device's files. The
 *   profile is made to *mirror* the snapshot — a synced file the snapshot does
 *   not carry is removed, so rows from two different configurations can never
 *   mix. Only files in {@link SYNCED_FILES} are ever written or removed, and a
 *   verified backup of all of them is taken before the first byte changes, so
 *   {@link rollback} can put the profile back exactly as it was.
 * - rollback: restore the newest backup point and drop it from the stack.
 */
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { git, hasCommit, isRepo, failureLine, GitError } from './git.js'
import * as gitBackend from './backends/git.js'
import {
  deleteTarget as deleteWebdavTarget,
  fetchSnapshot as fetchWebdavSnapshot,
  listTargets as listWebdavTargets,
  publishSnapshot as publishWebdavSnapshot,
} from './backends/webdav.js'
import {
  BackendError,
  backendCapabilities,
  displayTarget,
  normalizeBackend,
  publicConfig,
  remoteConfigured,
  sanitizeUrl,
  validateWebdavUrl,
} from './backends/index.js'
import { mergeByKind, parseBlocks } from './merge.js'
import { scanSecrets } from './secrets.js'
import { COMPATIBILITY_VERSION, describePlugin, evaluateLocal, evaluateRecorded } from './compat.js'
import { parseVersion, satisfies } from './semver.js'
import { assemblePatch, hunkBody, isBinaryPatch, isBinaryText, wholeFileHunks } from './diff.js'
import {
  DEFAULT_DATA_PATHS,
  collectTextFiles,
  copyPathTo,
  dataAbsPath,
  describeKnownDataPaths,
  describePath,
  hashPath,
  installedPackages,
  normalizeDataPaths,
  restorePath,
  warningsFor,
} from './data.js'
import {
  ENVIRONMENT_BRANCH_PREFIX,
  defaultEnvironment,
  environmentById,
  environmentManifest,
  environmentView,
  environmentWithBranch,
  environmentWithName,
  isUsableBranchName,
  normalizeEnvironmentBucket,
  normalizeEnvironmentName,
  normalizeEnvironments,
  resolveEnvironmentBranch,
  worktreeSegments,
} from './environments.js'

/** Files that make up a profile's portable configuration. */
export const SYNCED_FILES = Object.freeze([
  'package.json',
  'cordis.patch.yml',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
])

/**
 * Files an install owns rather than a person. `pnpm install` rewrites the
 * lockfile on every run, so its local bytes are an artifact of the last install
 * and a mismatch against the anchor is not unsynced work: a download replaces
 * it (the merge rule already takes one side) and the backup keeps the old bytes.
 * A workspace file is a human edit — `allowBuilds` lives there — so it stays
 * under drift protection.
 */
export const INSTALL_MANAGED_FILES = Object.freeze(['pnpm-lock.yaml'])

/** Repository-relative manifest of what the last upload contained. */
const MANIFEST_FILE = 'manifest.json'
const STATE_VERSION = 1
/**
 * Manifest layout version; 3 adds the `compatibility` section. Older files stay
 * readable, and a version that predates it is verified locally when possible.
 */
const MANIFEST_VERSION = 3

/** @typedef {'push' | 'pull' | 'rollback' | 'status' | 'config' | 'restore'} RunAction */

/** How many apply backups stay restorable before the oldest one is pruned. */
const ROLLBACK_KEEP = 5

/** How many versions one page lists by default, and the hard cap a caller may ask for. */
const HISTORY_LIMIT = 20
const HISTORY_MAX = 100

/**
 * How many remote branches one discovery may examine.
 *
 * Discovery fetches the branches it will look at, so the work has to be
 * bounded. A repository with more branches than this only has its env/*
 * branches and the configured default branch examined: those are the channels
 * this plugin creates.
 */
const DISCOVERY_BRANCH_MAX = 100

/**
 * The automatic-upload schedule, counted in whole hours or days.
 *
 * The granularity is deliberately coarse: an upload writes a commit, and a
 * profile is edited by hand, so a finer unit would only add repository noise.
 * The upper bounds keep the Host's timer inside the range a single
 * `setTimeout` can hold (2^31-1 ms is just under 25 days).
 */
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const INTERVAL_LIMITS = Object.freeze({
  hour: { min: 1, max: 720 },
  day: { min: 1, max: 30 },
})
const DEFAULT_UPLOAD_INTERVAL = Object.freeze({ value: 1, unit: 'hour' })

/**
 * How many candidate versions one compatibility filter may examine.
 *
 * The date dimension is pushed down to git, but a version's compatibility is
 * judged on this device from the snapshot it carries, so that scan is bounded
 * instead of walking the whole branch: one page examines at most its offset
 * plus this many candidates from the newest version, and stops as soon as it
 * has one match more than the page shows (enough to answer "is there another
 * page"). Paging therefore stays linear in the page number instead of walking
 * the whole branch for every request.
 */
const HISTORY_SCAN = 100

/**
 * A diff is bounded twice: a change above this many added and removed lines is
 * reported as its file list alone, and a patch longer than this many characters
 * is not sent in full. Plugin data can be a large tree, and a diff a person
 * cannot read is not worth generating.
 */
const DIFF_PATCH_MAX_LINES = 2000
const DIFF_PATCH_MAX_CHARS = 200_000

/**
 * How one file pair is handed to git for a line diff.
 *
 * `--no-index` compares two paths that need not belong to a repository, which
 * is exactly a profile file and its counterpart in the sync worktree. Rename
 * detection, text conversion and external drivers are all switched off so the
 * patch is the bytes on disk; the paths themselves never reach the page.
 */
const DIFF_PATH_OPTIONS = Object.freeze([
  '-c',
  'core.quotepath=false',
  'diff',
  '--no-index',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--unified=3',
  '--',
])

/**
 * @typedef {object} SyncConfig
 * @property {string} repoUrl - remote to `git push`/`git fetch`; empty keeps the repository local.
 * @property {string} branch - branch to track.
 * @property {boolean} autoPush - commit and push automatically once the upload interval has passed.
 * @property {boolean} autoPull - fetch and merge at startup and before an upload.
 * @property {number} uploadIntervalValue - whole hours or days between automatic uploads.
 * @property {'hour' | 'day'} uploadIntervalUnit - unit of {@link uploadIntervalValue}.
 */

/** @returns {SyncConfig} */
export function defaultConfig() {
  return {
    backend: 'git',
    repoUrl: '',
    webdavUrl: '',
    webdavUsername: '',
    // Local only: written into state.json (0600) and never into a snapshot,
    // a manifest, a log line or an error message.
    webdavPassword: '',
    branch: 'main',
    autoPush: false,
    autoPull: true,
    uploadIntervalValue: DEFAULT_UPLOAD_INTERVAL.value,
    uploadIntervalUnit: DEFAULT_UPLOAD_INTERVAL.unit,
    dataPaths: [...DEFAULT_DATA_PATHS],
  }
}

/**
 * Normalise an automatic-upload schedule taken from a configuration or a patch.
 *
 * `debounceMs` is the pre-interval spelling of the same setting. It is honoured
 * only while neither new key is present, and converted by rounding up so a
 * migrated device never uploads more often than it used to.
 *
 * @param {{ uploadIntervalValue?: unknown, uploadIntervalUnit?: unknown, debounceMs?: unknown }} [input]
 * @returns {{ uploadIntervalValue: number, uploadIntervalUnit: 'hour' | 'day' }}
 */
export function normalizeUploadInterval(input = {}) {
  const requested = wholeNumber(input.uploadIntervalValue)
  if (requested !== undefined) {
    const unit = input.uploadIntervalUnit === 'day' ? 'day' : 'hour'
    return { uploadIntervalValue: clampInterval(requested, unit), uploadIntervalUnit: unit }
  }
  const legacy = wholeNumber(input.debounceMs)
  if (legacy !== undefined && legacy > 0) {
    return {
      uploadIntervalValue: clampInterval(Math.ceil(legacy / HOUR_MS), 'hour'),
      uploadIntervalUnit: 'hour',
    }
  }
  return {
    uploadIntervalValue: clampInterval(DEFAULT_UPLOAD_INTERVAL.value, DEFAULT_UPLOAD_INTERVAL.unit),
    uploadIntervalUnit: DEFAULT_UPLOAD_INTERVAL.unit,
  }
}

/**
 * The configured interval in milliseconds, which is what the Host timer needs.
 *
 * @param {{ uploadIntervalValue?: unknown, uploadIntervalUnit?: unknown }} [config]
 * @returns {number}
 */
export function autoUploadIntervalMs(config = {}) {
  const { uploadIntervalValue, uploadIntervalUnit } = normalizeUploadInterval(config)
  return uploadIntervalValue * (uploadIntervalUnit === 'day' ? DAY_MS : HOUR_MS)
}

/** A whole number from user input, or `undefined` when the field is absent or junk. */
function wholeNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
}

/** @param {number} value @param {'hour' | 'day'} unit */
function clampInterval(value, unit) {
  const { min, max } = INTERVAL_LIMITS[unit]
  return Math.min(Math.max(value, min), max)
}

/**
 * A stored configuration with every field present and the schedule normalised.
 *
 * @param {Record<string, any> | undefined} raw
 * @returns {SyncConfig}
 */
function normalizeConfig(raw) {
  const merged = { ...defaultConfig(), ...(raw ?? {}) }
  const named = raw?.uploadIntervalValue !== undefined || raw?.uploadIntervalUnit !== undefined
  const interval = normalizeUploadInterval(
    named
      ? { uploadIntervalValue: merged.uploadIntervalValue, uploadIntervalUnit: merged.uploadIntervalUnit }
      : { debounceMs: raw?.debounceMs },
  )
  // The pre-interval spelling is migrated on read; keeping it would let a stale
  // value win again the next time a caller writes the configuration back.
  delete merged.debounceMs
  return {
    ...merged,
    ...interval,
    // An unknown or missing backend is always the git behaviour, which is what
    // makes an upgraded profile need no change at all.
    backend: normalizeBackend(merged.backend),
    repoUrl: String(merged.repoUrl ?? '').trim(),
    webdavUrl: sanitizeUrl(merged.webdavUrl),
    webdavUsername: String(merged.webdavUsername ?? '').trim(),
    webdavPassword: String(merged.webdavPassword ?? ''),
  }
}

/**
 * Build an engine bound to one profile.
 *
 * @param {object} options
 * @param {string} options.home - `$DSH_HOME`.
 * @param {string} options.profileName - profile directory name, e.g. `web`.
 * @param {string} options.profileDir - absolute profile directory.
 * @param {string} [options.deviceId] - stable per-device label written into the manifest.
 * @param {(line: string) => void} [options.log] - diagnostic sink.
 * @param {() => Promise<{ ok: boolean, log?: string }>} [options.install] - runs the profile's package install.
 * @param {string} [options.dshVersion] - the running DSH version, used to evaluate plugin requirements.
 * @param {string} [options.platform] - platform to check plugin `os` restrictions against.
 * @param {string} [options.arch] - architecture to check plugin `cpu` restrictions against.
 */
export function createEngine(options) {
  const { home, profileName, profileDir, log } = options
  const stateDir = path.join(home, 'settings-sync')
  /**
   * The worktree of the environment the current operation acts on.
   *
   * It is re-derived from the state file at the start of every public method.
   * The inherited environment keeps the historical repo directory, so an
   * upgraded device finds its existing checkout where it always was.
   */
  let repoDir = path.join(stateDir, 'repo')
  const statePath = path.join(stateDir, 'state.json')
  const backupsDir = path.join(stateDir, 'backups')
  const deviceId = options.deviceId ?? 'device'
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch

  /** The backend the stored configuration selects. */
  function backendOf(config) {
    return normalizeBackend(config?.backend)
  }

  /**
   * Connection facts for the WebDAV transport.
   *
   * The object is built per call and never stored: the password leaves the
   * state file only to become an Authorization header.
   */
  function webdavConnection(config, branch) {
    return {
      url: sanitizeUrl(config.webdavUrl),
      username: String(config.webdavUsername ?? ''),
      password: String(config.webdavPassword ?? ''),
      branch,
      profile: profileName,
    }
  }

  /** A REMOTE channel as a person should read it, without credentials. */
  function remoteChannelLabel(config, branch) {
    return backendOf(config) === 'webdav'
      ? displayTarget(config, branch) || branch
      : `origin/${branch}`
  }

  /** The runtime facts every compatibility check is made against. */
  function runtimeFacts() {
    const declared = typeof options.dshVersion === 'string' && options.dshVersion.trim() !== ''
      ? options.dshVersion.trim()
      : undefined
    // An invalid version cannot judge a range: report compatibility as unknown
    // instead of turning every requirement into a conflict.
    const version = declared !== undefined && parseVersion(declared) !== undefined ? declared : undefined
    return { version, platform, arch }
  }

  /** The manifest of one plugin installed in this profile, if it is there. */
  async function localPluginManifest(name) {
    const target = path.join(profileDir, 'node_modules', ...String(name).split('/'), 'package.json')
    return readJson(await readOptional(target))
  }

  /**
   * Exact dependency versions pinned by this profile's lockfile.
   *
   * Only the root importer matters: the profile is a single package, and its
   * dependency versions are what a restore installs.
   */
  async function lockfileVersions() {
    const parsed = lockfileImporter(await readOptional(profilePath('pnpm-lock.yaml')))
    return parsed
  }

  /**
   * These devices' grants for an exact plugin version on this DSH version.
   *
   * DSH keeps them in `compatibility.json`; a malformed file is ignored here and
   * the engine simply reports the unexempted result instead of refusing to work.
   */
  async function readExemptions() {
    /** @type {Record<string, string[]>} */
    const exemptions = {}
    try {
      const parsed = readJson(await readOptional(path.join(profileDir, 'compatibility.json')))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return exemptions
      for (const [key, versions] of Object.entries(parsed)) {
        if (!Array.isArray(versions)) continue
        exemptions[key] = versions.filter((version) => typeof version === 'string')
      }
    } catch {
      return exemptions
    }
    return exemptions
  }

  /**
   * Describe the plugins a snapshot installs, so another device can judge them.
   *
   * The snapshot's own package.json decides which dependencies matter, while the
   * installed manifests supply the requirements. A package that is installed at
   * a different version than the lockfile pins is recorded as a mismatch: its
   * requirements may not describe the version the snapshot would install.
   */
  async function buildCompatibility() {
    const runtime = runtimeFacts()
    const packageJson = readJson(await readOptional(repoPath(repoRel('package.json'))))
    const dependencies = packageJson?.dependencies !== null && typeof packageJson?.dependencies === 'object'
      ? packageJson.dependencies
      : {}
    const bundleList = Array.isArray(packageJson?.dsh?.profile?.bundles)
      ? packageJson.dsh.profile.bundles
      : undefined
    const rowPlugins = patchPluginNames(
      await readOptional(repoPath(repoRel('cordis.patch.yml'))),
      Object.keys(dependencies),
    )
    const locked = await lockfileVersions()
    /** @type {Array<Record<string, any>>} */
    const plugins = []
    for (const name of Object.keys(dependencies).sort()) {
      const bundle = bundleList === undefined ? true : bundleList.includes(name)
      const referenced = bundle || rowPlugins.has(name)
      const manifest = await localPluginManifest(name)
      const expectedVersion = locked[name]
      if (manifest === undefined) {
        // A selected bundle that is not installed cannot be judged; a plain
        // library that is absent is not part of the composed plugin tree.
        if (!referenced) continue
        plugins.push({
          name,
          bundle,
          ...(expectedVersion === undefined ? {} : { expectedVersion }),
          missing: true,
        })
        continue
      }
      const entry = describePlugin(manifest, {
        name,
        bundle,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      })
      // A profile patch row can name a package that is not in the bundle list.
      // DSH checks that row too, so it is recorded even when no bundle selects it.
      if (!referenced) continue
      if (
        (expectedVersion !== undefined && entry.version !== expectedVersion)
        || (isVersionRange(dependencies[name]) && !satisfies(entry.version, dependencies[name]))
      ) {
        entry.versionMismatch = true
      }
      plugins.push(entry)
    }
    return {
      schemaVersion: COMPATIBILITY_VERSION,
      runtimeVersion: runtime.version ?? null,
      platform: runtime.platform,
      arch: runtime.arch,
      nodeVersion: process.version,
      plugins,
    }
  }

  /**
   * Judge one snapshot's plugins against this device's DSH.
   *
   * A manifest from this plugin carries the requirements directly. An older
   * manifest is checked against locally installed manifests when their versions
   * match the snapshot's lockfile; otherwise the result stays unknown instead of
   * pretending a different version's requirements describe this one.
   *
   * @param {(rel: string) => Promise<string | undefined>} read - reads a repository-relative file.
   * @returns {Promise<Record<string, any>>}
   */
  async function compatibilityForSource(read) {
    const runtime = runtimeFacts()
    try {
      const exemptions = await readExemptions()
      const manifest = readJson(await read(MANIFEST_FILE))
      if (manifest?.compatibility !== undefined) {
        return evaluateRecorded(manifest.compatibility, runtime, exemptions)
      }
      const packageJson = readJson(await read(repoRel('package.json')))
      const dependencies = packageJson?.dependencies !== null && typeof packageJson?.dependencies === 'object'
        ? Object.keys(packageJson.dependencies)
        : []
      const rowPlugins = patchPluginNames(await read(repoRel('cordis.patch.yml')), dependencies)
      const locked = lockfileImporter(await read(repoRel('pnpm-lock.yaml')))
      return await evaluateLocal(packageJson, locked, localPluginManifest, runtime, exemptions, rowPlugins)
    } catch (error) {
      return {
        status: 'unknown',
        source: 'none',
        runtimeVersion: runtime.version ?? null,
        platform: runtime.platform,
        arch: runtime.arch,
        plugins: 0,
        reasons: [],
        unresolved: [],
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** @param {string} message */
  const trace = (message) => log?.(message)

/**
   * The state file as stored, without the "current environment" projection.
   *
   * A state file written before environments existed has no `environments`
   * key. Its four historical top-level fields are the inherited channel's
   * state, so they seed that environment's bucket without a migration write.
   *
   * @returns {Promise<{ config: SyncConfig, environments: Array<Record<string, any>>, currentEnvironment: string | null, environmentState: Record<string, ReturnType<typeof normalizeEnvironmentBucket>>, lastRun: any }>}
   */
  async function readRawState() {
    let raw
    try {
      raw = JSON.parse(await readFile(statePath, 'utf8'))
    } catch {
      raw = undefined
    }
    const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    const config = normalizeConfig(source.config)
    const { environments, currentEnvironment, legacy } = normalizeEnvironments(source)
    const legacyBucket = normalizeEnvironmentBucket({
      lastApplied: source.lastApplied,
      rollbackPoints: source.rollbackPoints,
      pendingUploadAt: source.pendingUploadAt,
      dataPaths: config.dataPaths,
    })
    const stored = source.environmentState !== null
      && typeof source.environmentState === 'object'
      && !Array.isArray(source.environmentState)
      ? source.environmentState
      : {}
    /** @type {Record<string, ReturnType<typeof normalizeEnvironmentBucket>>} */
    const environmentState = {}
    for (const environment of environments) {
      const storedBucket = stored[environment.id]
      const bucket = normalizeEnvironmentBucket(storedBucket)
      if (legacy || (environment.builtin === true && storedBucket === undefined)) {
        bucket.lastApplied = legacyBucket.lastApplied
        bucket.rollbackPoints = legacyBucket.rollbackPoints
        bucket.pendingUploadAt = legacyBucket.pendingUploadAt
      }
      if (bucket.dataPaths === undefined) bucket.dataPaths = config.dataPaths
      environmentState[environment.id] = bucket
    }
    return {
      config,
      environments,
      currentEnvironment,
      environmentState,
      lastRun: source.lastRun ?? null,
    }
  }

  /**
   * The state as the current environment sees it.
   *
   * `lastApplied`, `rollbackPoints` and `pendingUploadAt` are projected from the
   * current environment's bucket, so every call site keeps meaning "this
   * channel" while the file stores one bucket per environment.
   *
   * @returns {Promise<{ config: SyncConfig, environments: Array<Record<string, any>>, currentEnvironment: string | null, environment: Record<string, any> | undefined, branch: string, environmentState: Record<string, ReturnType<typeof normalizeEnvironmentBucket>>, lastApplied: Record<string, string>, lastRun: any, rollbackPoints: any[], pendingUploadAt: string | null }>}
   */
  async function readState() {
    const base = await readRawState()
    const environment = environmentById(base.environments, base.currentEnvironment)
    const bucket = base.currentEnvironment === null ? undefined : base.environmentState[base.currentEnvironment]
    const dataPaths = Array.isArray(bucket?.dataPaths) ? bucket.dataPaths : base.config.dataPaths
    return {
      config: { ...base.config, dataPaths },
      environments: base.environments,
      currentEnvironment: base.currentEnvironment,
      environment,
      branch: environment?.branch ?? base.config.branch ?? 'main',
      environmentState: base.environmentState,
      lastApplied: bucket?.lastApplied ?? {},
      lastRun: base.lastRun,
      rollbackPoints: bucket?.rollbackPoints ?? [],
      pendingUploadAt: bucket?.pendingUploadAt ?? null,
    }
  }

  /**
   * Merge a patch into the state file.
   *
   * Environment-scoped fields are written into the current environment's
   * bucket (the environment that is current *after* the patch, so a patch that
   * switches also seeds the destination). `environmentState` additionally
   * accepts explicit per-environment patches, which is how create/switch/delete
   * move or clear a bucket without racing the projection.
   *
   * The historical top-level fields are kept as mirrors of the current
   * environment so a downgraded reader, or a person opening `state.json`, still
   * sees the channel that is in use.
   *
   * @param {Partial<{ config: SyncConfig, lastApplied: Record<string, string>, lastRun: any, rollbackPoints: any[], pendingUploadAt: string | null, environments: any[], currentEnvironment: string | null, environmentState: Record<string, any> }>} patch
   */
  async function writeState(patch) {
    const base = await readRawState()
    const switched = Object.prototype.hasOwnProperty.call(patch, 'currentEnvironment')
    const currentEnvironment = switched
      ? (patch.currentEnvironment === null ? null : String(patch.currentEnvironment))
      : base.currentEnvironment
    const environments = Array.isArray(patch.environments) ? patch.environments : base.environments
    /** @type {Record<string, any>} */
    const buckets = {}
    for (const [id, bucket] of Object.entries(base.environmentState)) buckets[id] = { ...bucket }
    if (patch.environmentState !== null && typeof patch.environmentState === 'object') {
      for (const [id, bucketPatch] of Object.entries(patch.environmentState)) {
        if (bucketPatch === null) {
          delete buckets[id]
          continue
        }
        buckets[id] = { ...(buckets[id] ?? normalizeEnvironmentBucket(undefined)), ...bucketPatch }
      }
    }
    const scoped = {
      lastApplied: patch.lastApplied,
      rollbackPoints: patch.rollbackPoints,
      pendingUploadAt: patch.pendingUploadAt,
    }
    if (currentEnvironment !== null && buckets[currentEnvironment] !== undefined) {
      for (const [key, value] of Object.entries(scoped)) {
        if (value !== undefined) buckets[currentEnvironment][key] = value
      }
    }
    let config = base.config
    if (patch.config !== undefined) {
      const { dataPaths, ...global } = patch.config
      const inherited = defaultEnvironment(environments)
      const mirror = currentEnvironment === null || (inherited !== undefined && currentEnvironment === inherited.id)
        ? dataPaths
        : config.dataPaths
      config = { ...global, ...(mirror === undefined ? {} : { dataPaths: mirror }) }
      if (dataPaths !== undefined && currentEnvironment !== null) {
        buckets[currentEnvironment] = {
          ...(buckets[currentEnvironment] ?? normalizeEnvironmentBucket(undefined)),
          dataPaths,
        }
      }
    }
    const active = currentEnvironment === null ? undefined : buckets[currentEnvironment]
    const next = {
      schemaVersion: STATE_VERSION,
      deviceId,
      config,
      environments,
      currentEnvironment,
      environmentState: buckets,
      lastRun: patch.lastRun === undefined ? base.lastRun : patch.lastRun,
      // Legacy mirrors of the active channel; see the doc comment above.
      lastApplied: active?.lastApplied ?? {},
      rollbackPoints: active?.rollbackPoints ?? [],
      pendingUploadAt: active?.pendingUploadAt ?? null,
      updatedAt: new Date().toISOString(),
    }
    await mkdir(stateDir, { recursive: true })
    // The Host may settle a deadline while an engine operation finishes its own
    // state write; a shared temporary name would let one rename land on a file
    // the other already moved away.
    const temporary = `${statePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    // The configuration can hold a WebDAV password: the file is this device's
    // secret store, so it is readable by its owner only.
    await chmod(temporary, 0o600).catch(() => undefined)
    await rename(temporary, statePath)
    await chmod(statePath, 0o600).catch(() => undefined)
    return next
  }

  /** @param {RunAction} action */
  async function recordRun(action, result) {
    await writeState({
      lastRun: {
        at: new Date().toISOString(),
        action,
        ok: result.ok !== false,
        message: result.message ?? '',
      },
    })
  }

  /** The branch the current environment tracks. */
  function activeBranch(state) {
    return state.environment?.branch ?? state.config.branch ?? 'main'
  }

  /**
   * Point the worktree at the current environment before an operation.
   *
   * The inherited environment keeps the historical `settings-sync/repo`
   * directory; every other environment has its own directory under
   * `settings-sync/environments/`. Switching is therefore a directory swap,
   * never a checkout that could collide with uncommitted content.
   */
  async function activateEnvironment() {
    const state = await readState()
    repoDir = path.join(stateDir, ...worktreeSegments(state.environment ?? { builtin: true }))
    return state
  }

  /** The refusal a mutating action answers when no environment is selected. */
  async function noEnvironment(action) {
    const result = {
      ok: false,
      action,
      blocked: 'no-environment',
      message: 'no environment is selected; create or choose one first',
    }
    await recordRun(action, result)
    return result
  }

  /** Repository-relative path of one profile file. */
  function repoRel(file) {
    return `profiles/${profileName}/${file}`
  }

  /** Absolute path of a synced file in the profile. */
  function profilePath(file) {
    return path.join(profileDir, file)
  }

  /** Absolute path of a synced file in the worktree. */
  function repoPath(rel) {
    return path.join(repoDir, ...rel.split('/'))
  }

  /** @param {string} target */
  async function ensureDir(target) {
    await mkdir(target, { recursive: true })
  }

  /** Read a file, returning undefined when it does not exist. */
  async function readOptional(target) {
    try {
      return await readFile(target, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      throw error
    }
  }

  /** Parse JSON text, returning undefined instead of throwing. */
  function readJson(text) {
    if (text === undefined) return undefined
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }

  /** @param {string} content */
  function sha(content) {
    return createHash('sha256').update(content).digest('hex').slice(0, 16)
  }

  /**
   * Data paths this device backs up, resolved against the home.
   *
   * A path that escapes the home is dropped instead of trusted: the list is
   * user input, and the engine never reads outside the directory it owns.
   *
   * @returns {Promise<Array<{ key: string, abs: string, rel: string }>>}
   */
  async function dataTargets(extraKeys = []) {
    const { config } = await readState()
    const targets = []
    const keys = [...(Array.isArray(config.dataPaths) ? config.dataPaths : [])]
    for (const key of extraKeys) if (!keys.includes(key)) keys.push(key)
    for (const key of keys) {
      try {
        targets.push({ key, abs: dataAbsPath(home, key), rel: repoRel(`data/${key}`) })
      } catch {
        // Skip a path that no longer resolves inside the home.
      }
    }
    return targets
  }

  /**
   * Data paths the repository carries, whether or not this device picked them.
   *
   * A download restores what the snapshot describes: a device that never
   * configured a path still receives it, otherwise "download first, configure
   * later" would not work.
   *
   * @returns {Promise<string[]>}
   */
  async function manifestDataKeys() {
    const parsed = readJson(await readOptional(repoPath(MANIFEST_FILE)))
    const data = parsed?.data
    return data !== null && typeof data === 'object' ? Object.keys(data) : []
  }

  /** Data paths this device uploads or restores, whichever side names them. */
  async function restoreTargets() {
    return await dataTargets(await manifestDataKeys())
  }

  /**
   * Digests of the data paths as this device holds them.
   *
   * A directory is summarized by its content tree, so an unchanged directory
   * keeps the same digest even though its files were rewritten with new
   * timestamps.
   */
  async function dataLocalState() {
    const rows = []
    for (const target of await dataTargets()) {
      const digest = await hashPath(target.abs).catch(() => undefined)
      rows.push({ ...target, exists: digest !== undefined, digest })
    }
    return rows
  }

  /** Digests of the data paths as the sync worktree holds them. */
  async function dataRepoState() {
    const rows = []
    for (const target of await dataTargets()) {
      const digest = await hashPath(repoPath(target.rel)).catch(() => undefined)
      rows.push({ ...target, exists: digest !== undefined, digest })
    }
    return rows
  }

  /** What each configured data path looks like on this device, for the page. */
  async function dataStatus() {
    const rows = []
    for (const target of await restoreTargets()) {
      const summary = await describePath(target.abs).catch(() => ({ exists: false }))
      rows.push({ key: target.key, abs: target.abs, warnings: warningsFor(target.key), ...summary })
    }
    return rows
  }

  /**
   * The `data` section of one committed manifest.
   *
   * @param {string} ref - a commit-ish such as `HEAD`.
   * @returns {Promise<Record<string, { sha256: string }>>}
   */
  async function readManifestData(ref) {
    const parsed = readJson(await readAt(ref, MANIFEST_FILE))
    const data = parsed?.data
    return data !== null && typeof data === 'object' ? data : {}
  }

  /** Initialise the worktree and point `origin` at the configured remote. */
  async function ensureRepo() {
    const state = await readState()
    repoDir = path.join(stateDir, ...worktreeSegments(state.environment ?? { builtin: true }))
    const branch = activeBranch(state)
    await ensureDir(stateDir)
    if (!(await exists(repoDir)) || !(await isRepo(repoDir))) {
      await ensureDir(repoDir)
      await git(repoDir, ['init'])
      trace(`initialised worktree at ${repoDir}`)
    }
    const { config } = state
    // A WebDAV channel has no git remote: the mirror stays a local repository
    // that only holds this device's versions of the snapshots it fetched.
    if (backendOf(config) === 'git') {
      const { code: remoteCode, stdout: remoteUrl } = await git(repoDir, ['remote', 'get-url', 'origin'], { allowFail: true })
      const desired = config.repoUrl.trim()
      if (desired && (remoteCode !== 0 || remoteUrl.trim() !== desired)) {
        if (remoteCode === 0) await git(repoDir, ['remote', 'set-url', 'origin', desired])
        else await git(repoDir, ['remote', 'add', 'origin', desired])
      }
    }
    const { code: branchCode, stdout: branchOut } = await git(repoDir, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true })
    const headBranch = branchCode === 0 ? branchOut.trim() : ''
    const committed = await hasCommit(repoDir)
    if (!committed && headBranch !== branch) {
      // Unborn HEAD (fresh init) on the wrong default branch: put it on the configured one.
      await git(repoDir, ['checkout', '-B', branch], { allowFail: true })
    } else if (!headBranch) {
      await git(repoDir, ['checkout', '-B', branch], { allowFail: true })
    }
    return { ...config, branch }
  }

  /** Whether the worktree has uncommitted changes (works before the first commit). */
  async function isDirty() {
    const { code, stdout } = await git(repoDir, ['status', '--porcelain'], { allowFail: true })
    if (code !== 0) return false
    return stdout.trim().length > 0
  }

  /** Read one file from a committed tree, or undefined when it is not there. */
  async function readAt(ref, rel) {
    const { code, stdout } = await git(repoDir, ['show', `${ref}:${rel}`], { allowFail: true })
    return code === 0 ? stdout : undefined
  }

  /** Read one file from the committed tree, or undefined when untracked/absent. */
  async function readHead(rel) {
    return await readAt('HEAD', rel)
  }

  /**
   * Read the commits on this branch, newest first, with the synced paths each
   * one changed.
   *
   * `git log --name-status` is asked once for the whole list: a commit header
   * is marked with `\x01` and its fields are NUL-separated, so a subject that
   * happens to contain a separator cannot be split apart. A merge commit shows
   * no changed paths by design — its tree is the merged result, which is what a
   * restore of that version applies.
   *
   * The timestamp is the commit's own time, which is also what `--since` and
   * `--until` compare against, so the day a row is listed under and the day it
   * is filtered by can never disagree.
   *
   * @param {number} limit
   * @param {{ since?: string, until?: string }} [range] - instants git compares each commit against.
   * @param {number} [skip] - versions to skip before the first listed one; git walks them
   *   without emitting them, so a page does not pay for the rows it replaces.
   * @returns {Promise<Array<{ hash: string, short: string, at: string, author: string, subject: string, files: string[] }>>}
   */
  async function listVersions(limit, range, skip = 0) {
    if (!(await hasCommit(repoDir))) return []
    const { code, stdout } = await git(
      repoDir,
      [
        // Keep a non-ASCII data path readable instead of C-quoted.
        '-c',
        'core.quotepath=false',
        'log',
        `-n${limit}`,
        ...(skip > 0 ? [`--skip=${skip}`] : []),
        '--date-order',
        ...(range?.since === undefined ? [] : [`--since=${range.since}`]),
        ...(range?.until === undefined ? [] : [`--until=${range.until}`]),
        '--format=%x01%H%x00%h%x00%cI%x00%an%x00%s',
        '--name-status',
      ],
      { allowFail: true },
    )
    if (code !== 0) return []
    const prefix = `profiles/${profileName}/`
    const commits = []
    for (const line of stdout.split('\n')) {
      if (line.startsWith('\u0001')) {
        const [hash, short, at, author, subject] = line.slice(1).split('\u0000')
        commits.push({ hash, short, at, author, subject, changed: [] })
        continue
      }
      if (line.trim().length === 0) continue
      const current = commits[commits.length - 1]
      if (current === undefined) continue
      const fields = line.split('\t')
      if (fields.length < 2) continue
      // A rename lists `R100<TAB>old<TAB>new`; the new path is what the version holds.
      current.changed.push(fields[fields.length - 1])
    }
    return commits.map(({ changed, ...commit }) => {
      const files = []
      const seen = new Set()
      for (const rel of changed) {
        if (rel === MANIFEST_FILE) continue
        let label = rel
        if (rel.startsWith(prefix)) {
          const inner = rel.slice(prefix.length)
          // A directory data path changes many files; the page names the path once.
          label = inner.startsWith('data/')
            ? `data/${inner.slice('data/'.length).split('/')[0]}`
            : inner
        }
        if (seen.has(label)) continue
        seen.add(label)
        files.push(label)
      }
      return { ...commit, files }
    })
  }

  /** Display facts of one commit, tolerant of a history that moved meanwhile. */
  async function versionDetail(hash) {
    const { code, stdout } = await git(
      repoDir,
      ['show', '-s', '--format=%h%x00%cI%x00%an%x00%s', hash],
      { allowFail: true },
    )
    if (code === 0) {
      const [short, at, author, subject] = stdout.trim().split('\u0000')
      return { hash, short, at, author, subject }
    }
    return { hash, short: hash.slice(0, 7) }
  }

  /** @param {string} rel @param {string} content */
  async function writeRepoFile(rel, content) {
    const target = repoPath(rel)
    await ensureDir(path.dirname(target))
    await writeFile(target, content, 'utf8')
  }

  /**
   * Current state of every synced file on this device.
   * @returns {Promise<Array<{ file: string, rel: string, exists: boolean, content?: string, sha?: string }>>}
   */
  async function localFiles() {
    const result = []
    for (const file of SYNCED_FILES) {
      const content = await readOptional(profilePath(file))
      result.push({
        file,
        rel: repoRel(file),
        exists: content !== undefined,
        content,
        sha: content === undefined ? undefined : sha(content),
      })
    }
    return result
  }

  /**
   * Whether the manifest is missing or no longer describes this environment.
   *
   * A rename changes no snapshot file, so the manifest is the only place the new
   * name can be published. An upload that only skipped another device's files
   * must not rewrite it, or the skipped upload would look like a real one.
   */
  async function manifestNeedsWrite() {
    const text = await readOptional(repoPath(MANIFEST_FILE))
    if (text === undefined) return true
    const parsed = readJson(text)
    const current = await readState()
    if (current.environment === undefined) return false
    const recorded = parsed?.environment
    if (recorded === undefined) return true
    return recorded.id !== current.environment.id
      || String(recorded.name ?? '') !== current.environment.name
      || recorded.branch !== current.environment.branch
  }

  /**
   * Write the snapshot manifest, which describes what the repository holds.
   *
   * @returns {Promise<boolean>} whether the manifest changed.
   */
  async function writeManifest() {
    const state = await readState()
    const environment = state.environment
    /** @type {Record<string, { sha256: string, bytes: number }>} */
    const files = {}
    for (const file of SYNCED_FILES) {
      const content = await readOptional(repoPath(repoRel(file)))
      if (content === undefined) continue
      files[repoRel(file)] = { sha256: sha(content), bytes: Buffer.byteLength(content) }
    }
    /** @type {Record<string, { kind: string, sha256: string, bytes: number, files: number, emptyDirectories: number }>} */
    const data = {}
    for (const row of await dataRepoState()) {
      if (!row.exists || row.digest === undefined) continue
      data[row.key] = {
        kind: row.digest.kind,
        sha256: row.digest.sha256,
        bytes: row.digest.bytes,
        files: row.digest.files,
        emptyDirectories: row.digest.emptyDirectories,
      }
    }
    const manifest = {
      schemaVersion: MANIFEST_VERSION,
      device: deviceId,
      profile: profileName,
      ...(environment === undefined ? {} : { environment: environmentManifest(environment) }),
      updatedAt: new Date().toISOString(),
      files,
      data,
      compatibility: await buildCompatibility(),
    }
    const previous = await readOptional(repoPath(MANIFEST_FILE))
    if (previous !== undefined) {
      try {
        const parsed = JSON.parse(previous)
        if (
          parsed?.device === manifest.device &&
          JSON.stringify(parsed?.environment) === JSON.stringify(manifest.environment) &&
          JSON.stringify(parsed?.files) === JSON.stringify(manifest.files) &&
          JSON.stringify(parsed?.data) === JSON.stringify(manifest.data) &&
          JSON.stringify(parsed?.compatibility) === JSON.stringify(manifest.compatibility)
        ) {
          return false
        }
      } catch {
        // A corrupted manifest is simply rewritten.
      }
    }
    await writeRepoFile(MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`)
    return true
  }

  /** Scan the staged snapshot for credential-shaped content. */
  async function scanSnapshot() {
    const findings = []
    for (const file of SYNCED_FILES) {
      const content = await readOptional(repoPath(repoRel(file)))
      if (content === undefined) continue
      findings.push(...scanSecrets(repoRel(file), content))
    }
    for (const target of await dataTargets()) {
      const digest = await hashPath(repoPath(target.rel)).catch(() => undefined)
      if (digest === undefined) continue
      const scanned = await collectTextFiles(repoPath(target.rel))
      for (const entry of scanned.files) {
        const label = digest.kind === 'directory' ? `data/${target.key}/${entry.rel}` : `data/${target.key}`
        findings.push(...scanSecrets(label, entry.text))
      }
    }
    return findings
  }

  /**
   * Compare the repository tree against this device's profile.
   * @returns {Promise<Array<{ file: string, rel: string, status: 'remote-only' | 'local-only' | 'modified' | 'same', localSha?: string }>>}
   */
  async function diffAgainstRepo() {
    const rows = []
    for (const file of SYNCED_FILES) {
      const rel = repoRel(file)
      const remote = await readOptional(repoPath(rel))
      const local = await readOptional(profilePath(file))
      let status = 'same'
      if (remote !== undefined && local === undefined) status = 'remote-only'
      else if (remote === undefined && local !== undefined) status = 'local-only'
      else if (remote !== local) status = 'modified'
      rows.push({ file, rel, status, localSha: local === undefined ? undefined : sha(local) })
    }
    for (const target of await restoreTargets()) {
      const remote = await hashPath(repoPath(target.rel)).catch(() => undefined)
      const local = await hashPath(target.abs).catch(() => undefined)
      // Neither side carries this path: there is nothing to compare or show.
      if (remote === undefined && local === undefined) continue
      let status = 'same'
      if (remote !== undefined && local === undefined) status = 'remote-only'
      else if (remote === undefined && local !== undefined) status = 'local-only'
      else if (remote !== undefined && local !== undefined && remote.sha256 !== local.sha256) status = 'modified'
      rows.push({
        file: target.key,
        rel: target.rel,
        kind: 'data',
        dataKind: (local ?? remote)?.kind ?? 'file',
        status,
        localSha: local?.sha256,
        warnings: warningsFor(target.key),
      })
    }
    return rows
  }

  /** The change word one differing row carries: added, modified, or deleted. */
  function changeWord(status) {
    if (status === 'remote-only') return 'added'
    if (status === 'local-only') return 'deleted'
    return 'modified'
  }

  /**
   * The line-level difference between this device and the tree an apply would write.
   *
   * Both sides are read from disk: the profile as it is now, and the target tree —
   * the sync worktree for a download, the staged version for a restore. A file
   * present on one side only is added or removed whole, a modified pair is
   * compared by git, and plugin data is summarized instead of diffed: its format
   * belongs to the plugin that wrote it, and a tree can be binary or huge.
   *
   * @param {Array<Record<string, any>>} rows - the rows an apply would touch.
   * @param {(rel: string) => string} targetOf - absolute path of a row in the target tree.
   * @param {string[]} [notes] - collects the files whose line diff could not be read.
   * @returns {Promise<{ files: Array<{ path: string, status: string, additions: number, deletions: number, binary: boolean, patch: string }>, data: Array<{ path: string, status: string, kind: string }>, truncated: boolean }>}
   */
  async function buildChangeSet(rows, targetOf, notes = []) {
    /** @type {Array<{ file: string, status: string, binary?: boolean, hunks?: string }>} */
    const entries = []
    const data = []
    for (const row of rows) {
      if (row.kind === 'data') {
        data.push({ path: row.file, status: changeWord(row.status), kind: row.dataKind ?? 'file' })
        continue
      }
      const before = await readOptional(profilePath(row.file))
      const after = await readOptional(targetOf(row.rel))
      // A row that stopped differing between the scan and this call has nothing
      // to show; naming it would promise a write that will not happen.
      if (before === undefined && after === undefined) continue
      const status = before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified'
      if (status !== 'modified') {
        const only = status === 'added' ? after : before
        const binary = isBinaryText(only)
        entries.push({
          file: row.file,
          status,
          binary,
          ...(binary ? {} : { hunks: wholeFileHunks(only, status) }),
        })
        continue
      }
      if (isBinaryText(before) || isBinaryText(after)) {
        entries.push({ file: row.file, status, binary: true })
        continue
      }
      const patched = await git(
        repoDir,
        [...DIFF_PATH_OPTIONS, profilePath(row.file), targetOf(row.rel)],
        { allowFail: true },
      )
      // 0 and 1 are git's two normal answers (same, different); anything else
      // degrades to the file list instead of failing the whole preview.
      if (patched.code !== 0 && patched.code !== 1) {
        notes.push(row.file + ': ' + failureLine(patched.stderr, 'the diff could not be read'))
        entries.push({ file: row.file, status })
        continue
      }
      const hunks = hunkBody(patched.stdout)
      const binary = hunks === undefined && isBinaryPatch(patched.stdout)
      if (hunks === undefined && !binary) continue
      entries.push({ file: row.file, status, binary, ...(hunks === undefined ? {} : { hunks }) })
    }
    const assembled = assemblePatch(entries, {
      maxLines: DIFF_PATCH_MAX_LINES,
      maxChars: DIFF_PATCH_MAX_CHARS,
    })
    return { ...assembled, data }
  }

  /**
   * Evidence that this device already carries configuration of its own.
   *
   * A freshly bootstrapped profile is not "configured": its patch layer holds no
   * rows and its package.json carries nothing beyond the profile template. A
   * device where someone picked a model, added a provider row, or installed a
   * plugin is configured, and adopting a repository over it destroys that work —
   * so the download asks first instead of trusting a drift anchor that does not
   * exist yet on a first apply.
   *
   * @returns {Promise<{ hasOwn: boolean, patchRows: number, extraDependencies: string[], extraBundles: string[] }>}
   */
  async function localOwnConfiguration() {
    /** @type {{ hasOwn: boolean, patchRows: number, extraDependencies: string[], extraBundles: string[] }} */
    const result = { hasOwn: false, patchRows: 0, extraDependencies: [], extraBundles: [] }

    const patch = await readOptional(profilePath('cordis.patch.yml'))
    if (patch !== undefined) {
      const rows = parseBlocks(patch).rows.filter((row) => row.text.trim().length > 0)
      result.patchRows = rows.length
    }

    const localPackage = readJson(await readOptional(profilePath('package.json')))
    const repoPackage = readJson(await readOptional(repoPath(repoRel('package.json'))))
    if (localPackage !== undefined) {
      const localDeps = Object.keys(localPackage.dependencies ?? {})
      const repoDeps = new Set(Object.keys(repoPackage?.dependencies ?? {}))
      result.extraDependencies = localDeps.filter((name) => !repoDeps.has(name)).sort()
      const localBundles = localPackage.dsh?.profile?.bundles ?? []
      const repoBundles = new Set(repoPackage?.dsh?.profile?.bundles ?? [])
      result.extraBundles = localBundles.filter((name) => !repoBundles.has(name)).sort()
    }

    result.hasOwn = result.patchRows > 0 || result.extraDependencies.length > 0 || result.extraBundles.length > 0
    return result
  }

  /**
   * Record the repository content each device last agreed with.
   *
   * Comparing a local file against this anchor is what distinguishes "the
   * remote moved, local did not" (safe to overwrite) from "this device has
   * unsynced edits" (ask first).
   */
  async function refreshAnchors() {
    /** @type {Record<string, string>} */
    const anchors = {}
    for (const file of SYNCED_FILES) {
      const content = await readOptional(repoPath(repoRel(file)))
      if (content !== undefined) anchors[repoRel(file)] = sha(content)
    }
    for (const target of await restoreTargets()) {
      const digest = await hashPath(repoPath(target.rel)).catch(() => undefined)
      if (digest !== undefined) anchors[target.rel] = digest.sha256
    }
    await writeState({ lastApplied: anchors })
    return anchors
  }

  /**
   * Copy every synced file into a fresh backup directory.
   *
   * The point of the copy-back-then-compare is ordering: a download may only
   * touch the profile once this resolves, so "backup first" is enforced by the
   * caller instead of by convention.
   *
   * @param {RunAction} action - what the point is for, e.g. `pull`.
   * @param {RunAction} action - what the point is for, e.g. `pull`.
   * @param {Array<{ kind?: string, file: string, dataKind?: string, operation?: string }>} [pending]
   *   the rows this download will touch; data paths are copied only when they
   *   are about to be replaced.
   * @returns {Promise<{ id: string, dir: string, createdAt: string, action: RunAction, files: Array<{ file: string, existed: boolean, sha?: string, bytes?: number }>, data: Array<{ key: string, kind: string, existed: boolean, sha256?: string }> }>}
   */
  async function createRollbackPoint(action, pending = []) {
    const state = await readState()
    const environment = state.environment
    const createdAt = new Date().toISOString()
    const id = `${createdAt.replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`
    const dir = path.join(backupsDir, id)
    /** @type {Array<{ file: string, existed: boolean, sha?: string, bytes?: number }>} */
    const files = []
    for (const file of SYNCED_FILES) {
      const content = await readOptional(profilePath(file))
      if (content === undefined) {
        files.push({ file, existed: false })
        continue
      }
      await ensureDir(dir)
      const copy = path.join(dir, file)
      await copyFile(profilePath(file), copy)
      const copied = await readOptional(copy)
      if (copied !== content) {
        throw new Error(`backup of ${file} did not verify; nothing was applied`)
      }
      files.push({ file, existed: true, sha: sha(content), bytes: Buffer.byteLength(content) })
    }
    /** @type {Array<{ key: string, kind: string, existed: boolean, sha256?: string }>} */
    const data = []
    for (const row of pending) {
      if (row.kind !== 'data') continue
      const target = dataAbsPath(home, row.file)
      const digest = await hashPath(target).catch(() => undefined)
      if (digest === undefined) {
        data.push({ key: row.file, kind: row.dataKind ?? 'file', existed: false })
        continue
      }
      await ensureDir(dir)
      const copy = path.join(dir, 'data', ...row.file.split('/'))
      await copyPathTo(target, copy)
      data.push({ key: row.file, kind: digest.kind, existed: true, sha256: digest.sha256 })
    }
    return {
      id,
      dir,
      createdAt,
      action,
      ...(environment === undefined ? {} : { environment: environmentManifest(environment) }),
      files,
      data,
    }
  }

  /**
   * Push a finished backup point onto the rollback stack, pruning the oldest.
   *
   * @param {Awaited<ReturnType<typeof createRollbackPoint>>} point
   */
  async function pushRollbackPoint(point) {
    const { rollbackPoints } = await readState()
    const stack = [point, ...rollbackPoints]
    const kept = stack.slice(0, ROLLBACK_KEEP)
    for (const stale of stack.slice(ROLLBACK_KEEP)) {
      if (typeof stale?.dir === 'string') await rm(stale.dir, { recursive: true, force: true })
    }
    await writeState({ rollbackPoints: kept })
    return kept
  }

  /**
   * Put the profile back the way the newest backup point found it.
   *
   * Files the download created are removed again, files it overwrote get their
   * recorded bytes back, and files it deleted are restored — so the profile is
   * returned to the exact pre-download state rather than to a merge of both.
   *
   * @param {{ installRunner?: () => Promise<{ ok: boolean, log?: string }> }} [options]
   */
  async function rollback(options = {}) {
    const state = await readState()
    if (state.environment === undefined) return await noEnvironment('rollback')
    const point = state.rollbackPoints[0]
    if (point === undefined) {
      const result = {
        ok: false,
        action: 'rollback',
        blocked: 'nothing-to-roll-back',
        message: 'no downloaded configuration is waiting to be rolled back',
      }
      await recordRun('rollback', result)
      return result
    }
    if (point.environment?.id !== undefined && point.environment.id !== state.environment.id) {
      const result = {
        ok: false,
        action: 'rollback',
        blocked: 'environment-mismatch',
        environment: environmentView(state.environment, state.currentEnvironment),
        message: 'that backup belongs to another environment; rollback stays inside the current one',
      }
      await recordRun('rollback', result)
      return result
    }

    const restored = []
    const removed = []
    for (const entry of point.files) {
      const target = profilePath(entry.file)
      if (entry.existed === true) {
        const content = await readOptional(path.join(point.dir, entry.file))
        if (content === undefined) {
          const result = {
            ok: false,
            action: 'rollback',
            blocked: 'backup-missing',
            backupDir: point.dir,
            message: `the backup for ${entry.file} is gone (${point.dir}); restore it by hand`,
          }
          await recordRun('rollback', result)
          return result
        }
        await ensureDir(path.dirname(target))
        const temporary = `${target}.${process.pid}.tmp`
        await writeFile(temporary, content, 'utf8')
        await rename(temporary, target)
        restored.push(entry.file)
      } else if (await exists(target)) {
        await rm(target, { force: true })
        removed.push(entry.file)
      }
    }

    for (const entry of point.data ?? []) {
      const target = dataAbsPath(home, entry.key)
      const copy = path.join(point.dir, 'data', ...entry.key.split('/'))
      if (entry.existed === true) {
        if (!(await exists(copy))) {
          const result = {
            ok: false,
            action: 'rollback',
            blocked: 'backup-missing',
            backupDir: point.dir,
            message: `the backup for ${entry.key} is gone (${point.dir}); restore it by hand`,
          }
          await recordRun('rollback', result)
          return result
        }
        await restorePath(copy, target, entry.kind === 'directory' ? 'directory' : 'file')
        restored.push(entry.key)
      } else if (await exists(target)) {
        await rm(target, { recursive: true, force: true })
        removed.push(entry.key)
      }
    }

    await writeState({ rollbackPoints: state.rollbackPoints.slice(1) })

    /** @type {{ ok: boolean, log?: string } | undefined} */
    let install
    const touchesPackages = [...restored, ...removed].some((file) => file === 'package.json' || file.startsWith('pnpm-'))
    if (typeof options.installRunner === 'function' && touchesPackages) {
      install = await options.installRunner()
      if (!install.ok) trace(`profile install after rollback failed: ${install.log ?? ''}`)
    }

    const result = {
      ok: true,
      action: 'rollback',
      environment: environmentView(state.environment, state.currentEnvironment),
      restored,
      removed,
      backupDir: point.dir,
      rollbackPoint: { id: point.id, createdAt: point.createdAt },
      remaining: state.rollbackPoints.length - 1,
      install,
      restartRequired: true,
      message: `restored ${restored.length} file(s), removed ${removed.length} file(s) added by the download`,
    }
    await recordRun('rollback', result)
    return result
  }

  /**
   * Commit whatever the mirror holds after a remote adoption.
   *
   * A WebDAV channel is read as a whole snapshot, and the local mirror is a git
   * repository in both backends: committing the adoption is what keeps the
   * history, the version diff and the restore path working without a second
   * implementation.
   *
   * @param {string} message
   * @returns {Promise<boolean>} whether a commit was made
   */
  async function commitAdoption(message) {
    await git(repoDir, ['add', '-A'])
    const { code } = await git(repoDir, ['diff', '--cached', '--quiet'], { allowFail: true })
    if (code === 0) return false
    await git(repoDir, ['commit', '--no-verify', '-m', message], { allowFail: true })
    return true
  }

  /**
   * Bring the mirror up to date with the remote.
   *
   * A git remote that does not carry this branch yet is not a failure: it is
   * the normal state of a repository that was just created, and the upload that
   * follows seeds it. Which of the two it is gets asked of the remote, never
   * guessed from the wording of a fetch failure. A WebDAV channel has no fetch
   * at all: the transport downloads the snapshot the index describes, and the
   * adoption becomes one local version.
   *
   * @param {{ fetch?: boolean }} [options]
   * @returns {Promise<{ merged: boolean, conflicts: string[], notes: string[], remote: boolean, remoteEmpty: boolean, remoteSnapshot?: boolean, branchMissing: boolean, mergedFiles: string[], conflictedFiles: string[] }>}
   */
  async function reconcile(options = {}) {
    const state = await readState()
    const backend = backendOf(state.config)
    const branch = activeBranch(state)
    const result = {
      merged: false,
      conflicts: [],
      notes: [],
      remote: false,
      remoteEmpty: false,
      branchMissing: false,
      mergedFiles: [],
      conflictedFiles: [],
    }
    if (options.fetch === false) return result
    if (!remoteConfigured(state.config)) return result
    result.remote = true

    if (backend === 'webdav') {
      const cleanBefore = !(await isDirty())
      const fetched = await fetchWebdavSnapshot(webdavConnection(state.config, branch), { mirrorDir: repoDir })
      result.remoteEmpty = fetched.remoteEmpty === true
      result.branchMissing = fetched.targetMissing === true
      result.remoteSnapshot = fetched.snapshot === true
      result.remoteIndex = fetched.index
      for (const note of fetched.notes ?? []) result.notes.push(note)
      if (typeof fetched.profileMismatch === 'string' && fetched.profileMismatch !== '') {
        throw new BackendError(
          `the remote holds a snapshot for profile "${fetched.profileMismatch}", not "${profileName}"; refusing to mix them`,
          { blocked: 'foreign-profile' },
        )
      }
      if (fetched.snapshot !== true) {
        result.notes.push(
          result.remoteEmpty
            ? `the remote is empty; the next upload seeds ${branch}`
            : `the remote has no snapshot on ${branch} yet; the next upload creates it`,
        )
        return result
      }
      const changed = [...(fetched.adopted ?? []), ...(fetched.removed ?? [])]
      if (changed.length > 0 && cleanBefore) {
        await commitAdoption(`sync: adopt remote ${new Date().toISOString()}`)
        result.merged = true
        result.mergedFiles = changed
        result.notes.push(`adopted the remote snapshot on ${branch}`)
      } else if (changed.length > 0) {
        // The mirror has local uncommitted work: adopting would mix it into the
        // remote version, so the caller has to settle its own state first.
        result.notes.push('the local snapshot has uncommitted changes; the remote snapshot was fetched but not committed')
      }
      return result
    }

    const fetched = await gitBackend.fetchBranch(repoDir, branch)
    if (!fetched.ok) {
      if (fetched.reachable && fetched.branchMissing) {
        // The remote answered and simply has nothing at this branch: a brand new
        // repository, or one whose branch has not been pushed yet. Either way
        // the upload after this call creates it.
        result.branchMissing = true
        result.remoteEmpty = fetched.remoteEmpty
        result.notes.push(
          result.remoteEmpty
            ? `the remote is empty; the next upload seeds origin/${branch}`
            : `origin/${branch} does not exist yet; the next upload creates it`,
        )
        return result
      }
      throw new GitError(`could not read origin/${branch}: ${fetched.detail ?? 'fetch failed'}`, {
        stderr: fetched.stderr,
        code: 1,
      })
    }

    if (!(await hasCommit(repoDir))) {
      // Fresh worktree: adopt the remote history directly.
      await git(repoDir, ['checkout', '-B', branch, 'FETCH_HEAD'])
      result.merged = true
      result.remoteSnapshot = await snapshotAt('FETCH_HEAD')
      result.notes.push(`adopted origin/${branch}`)
      return result
    }

    result.remoteSnapshot = await snapshotAt('FETCH_HEAD')
    const { code: sameCode } = await git(repoDir, ['merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD'], { allowFail: true })
    if (sameCode === 0) return result // already contains the remote tip

    const merge = await git(repoDir, ['merge', '--no-ff', '--no-commit', 'FETCH_HEAD'], { allowFail: true })
    if (merge.code === 0) {
      result.mergedFiles = await changedFiles()
      await git(repoDir, ['commit', '--no-verify', '-m', `sync: merge origin/${branch}`], { allowFail: true })
      result.merged = true
      result.notes.push(`merged origin/${branch}`)
      return result
    }

    const resolved = await resolveConflicts()
    result.conflicts.push(...resolved.conflicts)
    result.notes.push(...resolved.notes)
    result.mergedFiles = resolved.resolved
    result.conflictedFiles = resolved.conflicted
    if (resolved.failed) {
      await git(repoDir, ['merge', '--abort'], { allowFail: true })
      result.merged = false
      return result
    }
    await git(repoDir, ['commit', '--no-verify', '-m', `sync: merge origin/${branch}`], { allowFail: true })
    result.merged = true
    return result
  }

  /**
   * Drop an uncommitted snapshot.
   *
   * A refused upload must not leave the rejected content lying in the worktree:
   * it would be staged again by the next upload and keep the profile unable to
   * sync. The worktree holds only this plugin's snapshot, so discarding
   * everything uncommitted is safe.
   */
  async function discardSnapshot() {
    await git(repoDir, ['reset', '--quiet'], { allowFail: true })
    if (await hasCommit(repoDir)) await git(repoDir, ['checkout', '--quiet', '--', '.'], { allowFail: true })
    await git(repoDir, ['clean', '-fdq'], { allowFail: true })
  }

  /**
   * Whether one commit carries a configuration snapshot.
   *
   * @param {string} ref - a commit-ish such as `HEAD` or `FETCH_HEAD`.
   * @returns {Promise<boolean>}
   */
  async function snapshotAt(ref) {
    if ((await readAt(ref, MANIFEST_FILE)) !== undefined) return true
    return (await readAt(ref, repoRel('package.json'))) !== undefined
  }

  /**
   * Whether the repository holds a configuration snapshot to download.
   *
   * Without this guard an empty repository reports every local file as
   * "local only" and a download would have nothing to write — the failure mode
   * that must never reach the profile.
   *
   * @returns {Promise<boolean>}
   */
  async function repositoryHasSnapshot() {
    if (!(await hasCommit(repoDir))) return false
    return await snapshotAt('HEAD')
  }

  /** Paths that the current (uncommitted or committed) merge changed. */
  async function changedFiles() {
    const { stdout } = await git(repoDir, ['diff', '--name-only', 'HEAD'], { allowFail: true })
    return stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  }

  /** Resolve conflicted paths with their file-semantics merge. */
  async function resolveConflicts() {
    const { stdout } = await git(repoDir, ['diff', '--name-only', '--diff-filter=U'])
    const rels = stdout.split('\n').map((line) => line.trim()).filter(Boolean)
    const conflicts = []
    const notes = []
    const resolved = []
    const conflicted = []
    let failed = false
    for (const rel of rels) {
      const base = await readStage(1, rel)
      const ours = await readStage(2, rel)
      const theirs = await readStage(3, rel)
      if (ours === undefined || theirs === undefined) {
        conflicts.push(`${rel}: one side deleted this file; resolve it by hand`)
        conflicted.push(rel)
        failed = true
        continue
      }
      const merged = mergeByKind(rel, base, ours, theirs)
      await writeRepoFile(rel, merged.content)
      await git(repoDir, ['add', '--', rel])
      conflicts.push(...merged.conflicts)
      notes.push(...merged.notes)
      resolved.push(rel)
      if (merged.conflicts.length > 0) conflicted.push(rel)
    }
    return { conflicts, notes, resolved, conflicted, failed: failed || rels.length === 0 }
  }

  /** @param {number} stage @param {string} rel */
  async function readStage(stage, rel) {
    const { code, stdout } = await git(repoDir, ['show', `:${stage}:${rel}`], { allowFail: true })
    return code === 0 ? stdout : undefined
  }

  /**
   * Upload this device's edited files.
   *
   * Files this device never edited keep the merged remote version, so a device
   * with an older copy cannot silently revert another device's change.
   *
   * @param {{ message?: string, fetch?: boolean, tryPush?: boolean }} [options]
   */
  async function push(options = {}) {
    const state = await readState()
    if (state.environment === undefined) return await noEnvironment('push')
    const config = await ensureRepo()
    const headBefore = new Map()
    for (const file of SYNCED_FILES) headBefore.set(file, await readHead(repoRel(file)))

    // A WebDAV remote has no fast-forward protection, so an upload always reads
    // the remote index first: that read is what detects a concurrent publish
    // instead of silently overwriting it. The startup-check setting still
    // governs the automatic check, not this read.
    const remoteReadNeeded = backendOf(state.config) === 'webdav' || config.autoPull
    const reconcileResult = await reconcile({ fetch: options.fetch !== false && remoteReadNeeded })
    const files = await localFiles()
    const overwritten = []
    const skipped = []
    let wroteAny = false
    const mergeNotes = [...reconcileResult.notes]
    const mergeConflicts = [...reconcileResult.conflicts]
    for (const entry of files) {
      if (!entry.exists) continue
      const base = headBefore.get(entry.file)
      const repoNow = await readOptional(repoPath(entry.rel))
      if (base === undefined && repoNow !== undefined) {
        // The repository already carries this file and this device has never
        // synced it: uploading would revert another device's configuration, so
        // the repository wins until this device downloads it.
        skipped.push(entry.rel)
        continue
      }
      if (base === undefined) {
        // Nothing in this repository yet: this upload seeds it.
        await writeRepoFile(entry.rel, entry.content)
        wroteAny = true
        continue
      }
      const localChanged = base !== entry.content
      const remoteChanged = repoNow !== undefined && repoNow !== base
      if (!localChanged) continue // untouched on this device: whatever merged stands
      if (!remoteChanged) {
        await writeRepoFile(entry.rel, entry.content)
        wroteAny = true
        continue
      }
      // Both sides moved: reconcile the local edit against the merged result,
      // using the pre-merge content as the common ancestor.
      const merged = mergeByKind(entry.rel, base, entry.content, repoNow)
      mergeNotes.push(...merged.notes)
      mergeConflicts.push(...merged.conflicts)
      if (merged.conflicts.length > 0) overwritten.push(entry.rel)
      await writeRepoFile(entry.rel, merged.content)
      wroteAny = true
    }

    // Data paths are never merged: their format belongs to the plugin that
    // wrote them, so an upload takes this device's copy wholesale.
    const dataRows = await dataLocalState()
    const headData = await readManifestData('HEAD')
    const selectedKeys = new Set(dataRows.map((row) => row.key))
    for (const key of Object.keys(headData)) {
      if (selectedKeys.has(key)) continue
      await rm(repoPath(repoRel(`data/${key}`)), { recursive: true, force: true })
      wroteAny = true
    }
    const dataOverwritten = []
    const dataSkipped = []
    for (const row of dataRows) {
      const repository = repoPath(row.rel)
      if (!row.exists) {
        if (headData[row.key] !== undefined || (await exists(repository))) {
          await rm(repository, { recursive: true, force: true })
          wroteAny = true
        }
        continue
      }
      const base = headData[row.key]?.sha256
      const current = await hashPath(repository).catch(() => undefined)
      if (base === undefined && current !== undefined) {
        dataSkipped.push(row.key)
        continue
      }
      if (base !== undefined && base === row.digest.sha256) continue
      if (base !== undefined && current !== undefined && current.sha256 !== base) dataOverwritten.push(row.key)
      await copyPathTo(row.abs, repository)
      wroteAny = true
    }
    if (dataSkipped.length > 0) {
      mergeNotes.push(`${dataSkipped.join(', ')}: the repository already carries this data; download it first`)
    }
    if (dataOverwritten.length > 0) {
      mergeNotes.push(`${dataOverwritten.join(', ')}: replaced the repository copy with this device's`)
    }

    // Always rewritten (it compares itself and returns false when unchanged): an
    // environment rename changes only the manifest, and a discovery on another
    // device reads the name from there.
    if (wroteAny || (await manifestNeedsWrite())) await writeManifest()

    await git(repoDir, ['add', '-A'])
    const findings = await scanSnapshot()
    if (findings.length > 0) {
      await discardSnapshot()
      const result = {
        ok: false,
        action: 'push',
        blocked: 'secrets',
        findings,
        message: `refused to commit: ${findings.length} credential-shaped value(s) found`,
      }
      await recordRun('push', result)
      return result
    }

    const { code: cleanCode } = await git(repoDir, ['diff', '--cached', '--quiet'], { allowFail: true })
    const committed = cleanCode !== 0
    if (committed) {
      const message = options.message ?? `sync: ${deviceId} ${new Date().toISOString()}`
      await git(repoDir, ['commit', '--no-verify', '-m', message])
    }
    // The commit this upload is based on: a WebDAV conflict rewinds to it,
    // adopts the newer remote snapshot, and merges this device's commit back on
    // top once.
    const baseCommit = committed
      ? (await git(repoDir, ['rev-parse', 'HEAD~1'], { allowFail: true })).stdout.trim()
      : (await git(repoDir, ['rev-parse', 'HEAD'], { allowFail: true })).stdout.trim()
    // A WebDAV conflict can only rewind to a parent commit; a first upload has
    // none, so such a conflict is reported instead of half-retried.
    const canRetryUpload = committed && /^[0-9a-f]{7,40}$/.test(baseCommit)

    // An empty repository with nothing to seed has no commit to push: `HEAD`
    // would not resolve and git would answer with a refspec error.
    if (!committed && !(await hasCommit(repoDir))) {
      const result = {
        ok: true,
        action: 'push',
        committed: false,
        pushed: false,
        seeded: false,
        files: [],
        overwritten: [],
        skipped: [],
        notes: mergeNotes,
        conflicts: mergeConflicts,
        anchors: await refreshAnchors(),
        pending: (await diffAgainstRepo()).filter((row) => row.status !== 'same'),
        message: 'nothing to upload',
      }
      await recordRun('push', result)
      return result
    }

    // The remote had no channel by this name, so this push is what creates it.
    const creating = reconcileResult.branchMissing === true
    const seeded = creating && reconcileResult.remoteEmpty === true
    /** @type {'git' | 'webdav'} */
    const backend = backendOf(state.config)

    let pushed = false
    let pushError
    let writeConflict = false
    if (options.tryPush !== false && remoteConfigured(state.config)) {
      if (backend === 'webdav') {
        const connection = webdavConnection(state.config, config.branch)
        let published = await publishWebdavSnapshot(connection, {
          mirrorDir: repoDir,
          previousIndex: reconcileResult.remoteIndex,
        })
        if (published.conflict === true && canRetryUpload) {
          // Someone published between this device's check and its upload:
          // rewind to the commit the upload was based on, adopt the newer
          // remote, and merge this device's commit back on top once.
          const localTip = (await git(repoDir, ['rev-parse', 'HEAD'], { allowFail: true })).stdout.trim()
          trace('the remote changed while uploading; adopting it and merging once')
          await git(repoDir, ['reset', '--hard', baseCommit], { allowFail: true })
          const again = await reconcile()
          const merge = await git(repoDir, ['merge', '--no-ff', '--no-commit', localTip], { allowFail: true })
          let mergeFailed = false
          if (merge.code !== 0) {
            const resolved = await resolveConflicts()
            mergeNotes.push(...resolved.notes)
            mergeConflicts.push(...resolved.conflicts)
            mergeFailed = resolved.failed
          }
          if (mergeFailed) {
            await git(repoDir, ['merge', '--abort'], { allowFail: true })
            await git(repoDir, ['reset', '--hard', localTip], { allowFail: true })
            writeConflict = true
            pushError = 'the remote changed while uploading and the changes conflict'
          } else {
            await git(repoDir, ['commit', '--no-verify', '-m', `sync: merge ${deviceId} ${new Date().toISOString()}`], { allowFail: true })
            published = await publishWebdavSnapshot(connection, {
              mirrorDir: repoDir,
              previousIndex: again.remoteIndex,
            })
            if (published.conflict === true) {
              writeConflict = true
              pushError = 'the remote kept changing while uploading'
            } else if (published.pushed === true) {
              pushed = true
            } else {
              pushError = published.error ?? 'the upload was refused'
            }
          }
        } else if (published.conflict === true) {
          writeConflict = true
          pushError = 'the remote changed while uploading'
        } else if (published.pushed === true) {
          pushed = true
        } else {
          pushError = published.error ?? 'the upload was refused'
        }
      } else {
        const attempt = await gitBackend.pushBranch(repoDir, config.branch, { creating })
        if (attempt.ok) {
          pushed = true
        } else {
          pushError = attempt.error
          if (attempt.retryable === true) {
            // Someone else pushed between our fetch and our push: reconcile, then retry once.
            const again = await reconcile()
            if (again.merged) {
              const retry = await gitBackend.pushBranch(repoDir, config.branch, { creating })
              if (retry.ok) {
                pushed = true
                pushError = undefined
              }
            }
          }
          if (pushError !== undefined && reconcileResult.remote === true && reconcileResult.remoteSnapshot === false) {
            mergeNotes.push('the repository has commits but no configuration snapshot; it was left untouched')
          }
        }
      }
    }

    const anchors = await refreshAnchors()
    const pending = await diffAgainstRepo()
    const notes = skipped.length > 0
      ? [...mergeNotes, `${skipped.join(', ')}: the repository already has these files; download them before uploading from this device`]
      : mergeNotes
    if (seeded) {
      notes.unshift(backend === 'webdav'
        ? `seeded an empty remote folder on ${config.branch}`
        : `seeded an empty repository on ${config.branch}`)
    }
    const result = {
      ok: !pushError,
      action: 'push',
      committed,
      pushed,
      seeded,
      branch: config.branch,
      environment: environmentView(state.environment, state.currentEnvironment),
      files: files.filter((entry) => entry.exists).map((entry) => entry.file),
      overwritten,
      skipped,
      notes,
      conflicts: mergeConflicts,
      anchors,
      pending: pending.filter((row) => row.status !== 'same'),
      ...(pushError
        ? { message: `push failed: ${pushError}`, pushError, ...(writeConflict ? { blocked: 'write-conflict' } : {}) }
        : { message: committed ? 'uploaded' : skipped.length > 0 ? 'the repository already has configuration for this profile; download it first' : 'nothing to upload' }),
    }
    await recordRun('push', result)
    return result
  }

  /**
   * Download the repository state into the profile.
   *
   * @param {{ dryRun?: boolean, confirm?: boolean, force?: boolean, acceptCompatibility?: boolean, withPatch?: boolean,
   *   installRunner?: () => Promise<{ ok: boolean, log?: string }> }} [options]
   */
  async function pull(options = {}) {
    const activeState = await readState()
    if (activeState.environment === undefined) return await noEnvironment('pull')
    const config = await ensureRepo()
    const dirty = await isDirty()
    if (dirty) {
      const result = {
        ok: false,
        action: 'pull',
        blocked: 'dirty',
        environment: environmentView(activeState.environment, activeState.currentEnvironment),
        message: 'the sync worktree has uncommitted changes; run an upload first',
      }
      await recordRun('pull', result)
      return result
    }

    const reconcileResult = await reconcile({ fetch: true })
    // A WebDAV remote is the authority on whether a snapshot exists: a remote
    // with no snapshot must never let this device apply an old local one.
    const hasSnapshot = backendOf(activeState.config) === 'webdav'
      ? reconcileResult.remoteSnapshot === true
      : await repositoryHasSnapshot()
    if (!hasSnapshot) {
      const remoteWord = backendOf(activeState.config) === 'webdav' ? 'the remote' : 'the repository'
      const result = {
        ok: false,
        action: 'pull',
        blocked: 'no-snapshot',
        emptyRemote: reconcileResult.remoteEmpty === true,
        environment: environmentView(activeState.environment, activeState.currentEnvironment),
        notes: reconcileResult.notes,
        message: reconcileResult.remoteEmpty === true
          ? `${remoteWord} is empty; upload from one device to seed it`
          : `${remoteWord} holds no configuration snapshot yet; upload from one device before downloading`,
      }
      await recordRun('pull', result)
      return result
    }
    const diff = (await diffAgainstRepo()).filter((row) => row.status !== 'same')
    const compatibility = await compatibilityForSource((rel) => readAt('HEAD', rel))
    // A download mirrors the snapshot for the four configuration files: a row the
    // snapshot does not carry becomes a removal. A data path is different — an
    // absent entry usually means the uploading device never picked that path, so
    // removing local data would destroy something the snapshot never described.
    const pending = diff
      .filter((row) => (row.kind === 'data' ? row.status !== 'local-only' : true))
      .map((row) => ({ ...row, operation: row.status === 'local-only' ? 'delete' : 'write' }))
    const state = await readState()
    const anchored = Object.keys(state.lastApplied).length > 0
    // A differing file whose local content is not what this device last synced
    // holds unsynced edits: writing over it (or removing it) loses work, so ask first.
    const drift = !anchored
      ? []
      : pending
          .filter((row) => row.status !== 'remote-only')
          .filter((row) => !INSTALL_MANAGED_FILES.includes(row.file))
          .filter((row) => state.lastApplied[row.rel] === undefined || state.lastApplied[row.rel] !== row.localSha)
          .map((row) => ({ file: row.file, rel: row.rel, operation: row.operation }))

    // An explicit human "yes" from the settings page. `force` is the older name
    // for the same consent and stays accepted.
    const consented = options.confirm === true || options.force === true
    const willWrite = pending.filter((row) => row.operation !== 'delete').map((row) => row.file)
    const willDelete = pending.filter((row) => row.operation === 'delete').map((row) => row.file)
    // A device that never synced this repository has no drift anchor, so nothing
    // above can protect the configuration it already carries.
    const ownConfig = anchored ? undefined : await localOwnConfiguration()
    // Two different refusals, kept distinct on the wire: `drift` is "you edited
    // this since the last sync", `confirm` is "this device was never synced and
    // already has its own configuration".
    const needsConfirm = pending.length > 0 && !consented && ownConfig?.hasOwn === true
    // The line diff is opt-in: it reads every differing file and asks git once
    // per pair, which a status poll or the startup check must not pay for.
    const changes = options.withPatch === true
      ? await buildChangeSet(pending, repoPath, reconcileResult.notes)
      : undefined

    const base = {
      action: 'pull',
      merged: reconcileResult.merged,
      conflicts: reconcileResult.conflicts,
      notes: reconcileResult.notes,
      diff,
      pending,
      ...(changes === undefined ? {} : { changes }),
      removed: willDelete,
      willWrite,
      willDelete,
      drift,
      ownConfig,
      needsConfirm,
      compatibility,
      branch: config.branch,
      environment: environmentView(state.environment, state.currentEnvironment),
    }

    if (options.dryRun) {
      const result = {
        ok: true,
        ...base,
        message: pending.length ? `${pending.length} file(s) would change` : 'already up to date',
      }
      await recordRun('pull', result)
      return result
    }
    if (pending.length === 0) {
      // Nothing to write, but this device now provably agrees with the
      // repository, so record the anchor for later drift detection.
      await refreshAnchors()
      const result = { ok: true, ...base, applied: [], keptLocal: [], message: 'already up to date' }
      await recordRun('pull', result)
      return result
    }
    const compatibilityChangesPlugins = pending.some(
      (row) => row.file === 'package.json' || row.file === 'pnpm-lock.yaml',
    )
    if (compatibility.status === 'conflict' && compatibilityChangesPlugins && options.acceptCompatibility !== true) {
      const result = {
        ok: false,
        ...base,
        blocked: 'compatibility',
        reason: 'incompatible-plugins',
        message: 'the repository configuration names plugins this DSH does not accept; confirm to force the download',
      }
      await recordRun('pull', result)
      return result
    }
    if (drift.length > 0 && !consented) {
      const result = {
        ok: false,
        ...base,
        blocked: 'drift',
        message: 'local edits would be overwritten; confirm to continue',
      }
      await recordRun('pull', result)
      return result
    }
    if (needsConfirm) {
      const result = {
        ok: false,
        ...base,
        blocked: 'confirm',
        reason: 'first-apply',
        message: 'this device already has its own configuration; confirm to replace it with the repository state',
      }
      await recordRun('pull', result)
      return result
    }
    if (reconcileResult.conflicts.length > 0) {
      const result = {
        ok: false,
        ...base,
        blocked: 'conflicts',
        message: 'the merge left conflicts; review them before applying',
      }
      await recordRun('pull', result)
      return result
    }

    // Ordering matters more than anything else here: the backup point is built,
    // verified and *recorded* before the first file is written or removed, so a
    // crash halfway through an apply still leaves a restorable profile.
    const point = await createRollbackPoint('pull', pending)
    await pushRollbackPoint(point)

    const applied = []
    const removed = []
    for (const row of pending) {
      if (row.kind === 'data') {
        const dataTarget = dataAbsPath(home, row.file)
        const restored = await restorePath(repoPath(row.rel), dataTarget, row.dataKind ?? 'file')
        applied.push({ file: row.file, status: 'written', kind: 'data', removed: restored.removed })
        continue
      }
      const target = profilePath(row.file)
      const remote = row.operation === 'delete' ? undefined : await readOptional(repoPath(row.rel))
      if (remote === undefined) {
        // The snapshot does not carry this file: mirroring it means the profile
        // must not carry it either, or two configurations would be mixed.
        if (await exists(target)) {
          await rm(target, { force: true })
          removed.push(row.file)
        }
        continue
      }
      await ensureDir(path.dirname(target))
      const temporary = `${target}.${process.pid}.tmp`
      await writeFile(temporary, remote, 'utf8')
      await rename(temporary, target)
      applied.push({ file: row.file, status: 'written' })
    }
    await refreshAnchors()

    /** @type {{ ok: boolean, log?: string } | undefined} */
    let install
    // Only a *written* package file needs an install. A removal must not trigger
    // one: the installer would recreate the very file the mirror just removed.
    const needsInstall = applied.some((entry) => entry.file === 'package.json' || entry.file.startsWith('pnpm-'))
    if (typeof options.installRunner === 'function' && needsInstall) {
      install = await options.installRunner()
      if (!install.ok) trace(`profile install failed: ${install.log ?? ''}`)
    }

    const result = {
      ok: true,
      ...base,
      applied,
      removed,
      backupDir: point.dir,
      rollbackPoint: { id: point.id, createdAt: point.createdAt },
      install,
      restartRequired: applied.length > 0 || removed.length > 0,
      message: `applied ${applied.length} file(s)${removed.length > 0 ? `, removed ${removed.length} file(s)` : ''}`,
    }
    await recordRun('pull', result)
    return result
  }

  /**
   * List one page of this profile's configuration versions, newest first.
   *
   * Read-only and offline: the page shows what this device already has. A
   * version another device pushed appears here after a download (or `Check`),
   * because that is when the fetch brings it into the local history.
   *
   * Pagination happens after filtering: `page` selects a slice of the versions
   * that survive the filters, so a filtered list pages over its matches instead
   * of paging the whole branch and then dropping rows. The day range is pushed
   * down to git (`--since`/`--until` against the commit time) together with the
   * page offset. A compatibility verdict is judged here, one snapshot at a time,
   * so that scan is bounded: one page examines at most
   * `(page - 1) * limit + HISTORY_SCAN` candidates from the newest version, and
   * one more match than it shows (enough to answer "is there another page").
   * `scanned` reports how many versions were judged, `more` whether another page
   * exists, and `scanLimited` whether the scan window ended before the answer
   * could be completed.
   *
   * @param {{ page?: number, limit?: number, from?: string, to?: string, compatibility?: string[] | string }} [options]
   *   `page` is one-based and defaults to 1; `limit` is the page size and is
   *   capped at {@link HISTORY_MAX}; `from`/`to` are `YYYY-MM-DD` days in this
   *   machine's time zone, both ends included; `compatibility` names any of
   *   `ok`, `conflict`, `unknown`.
   */
  async function history(options = {}) {
    const activeState = await readState()
    if (activeState.environment === undefined) {
      return {
        ok: false,
        action: 'history',
        blocked: 'no-environment',
        versions: [],
        message: 'no environment is selected; create or choose one first',
      }
    }
    const config = await ensureRepo()
    const requested = Number(options.limit)
    const limit = Math.min(
      Math.max(Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : HISTORY_LIMIT, 1),
      HISTORY_MAX,
    )
    const requestedPage = Number(options.page)
    const page = Number.isSafeInteger(requestedPage) && requestedPage >= 1 ? requestedPage : 1
    const offset = (page - 1) * limit
    const fromText = String(options.from ?? '').trim()
    const toText = String(options.to ?? '').trim()
    const fromDay = fromText === '' ? undefined : dayStartOf(fromText)
    const toDay = toText === '' ? undefined : dayStartOf(toText)
    const statuses = compatibilityStatuses(options.compatibility)
    const filtered = fromText !== '' || toText !== '' || statuses !== undefined
    /** The filter as the page should describe it, with the instants the call used. */
    const describeFilter = () =>
      filtered
        ? {
            from: fromText === '' ? null : fromText,
            to: toText === '' ? null : toText,
            since: fromDay === undefined ? null : isoInstant(fromDay),
            until: toDay === undefined ? null : isoInstant(dayEndOf(toDay)),
            compatibility: statuses ?? null,
          }
        : null
    /** @param {string} message */
    const refuse = (message) => ({
      ok: false,
      action: 'history',
      branch: config.branch,
      blocked: 'invalid-filter',
      filter: describeFilter(),
      message,
    })
    if (fromText !== '' && fromDay === undefined) {
      return refuse(`"${fromText}" is not a calendar day; use YYYY-MM-DD`)
    }
    if (toText !== '' && toDay === undefined) {
      return refuse(`"${toText}" is not a calendar day; use YYYY-MM-DD`)
    }
    if (fromDay !== undefined && toDay !== undefined && fromDay.getTime() > toDay.getTime()) {
      return refuse('the start day is after the end day')
    }
    if (statuses === null) {
      return refuse(`"${String(options.compatibility)}" is not a plugin compatibility verdict`)
    }
    const range =
      fromDay === undefined && toDay === undefined
        ? undefined
        : {
            ...(fromDay === undefined ? {} : { since: isoInstant(fromDay) }),
            ...(toDay === undefined ? {} : { until: isoInstant(dayEndOf(toDay)) }),
          }
    const runtime = runtimeFacts()
    const answer = (versions, more, scanned, scanLimited = false) => ({
      ok: true,
      action: 'history',
      branch: config.branch,
      environment: environmentView(activeState.environment, activeState.currentEnvironment),
      page,
      limit,
      filter: describeFilter(),
      more,
      scanned,
      scanLimited,
      runtimeVersion: runtime.version ?? null,
      versions,
      message:
        versions.length > 0
          ? versions.length + ' version(s)'
          : filtered
            ? 'no versions match the filter'
            : 'no versions yet',
    })

    if (statuses === undefined) {
      // The page offset is pushed down to git; one extra row is fetched only to
      // answer "is there another page" and is never judged for compatibility.
      const fetched = await listVersions(limit + 1, range, offset)
      const versions = fetched.slice(0, limit)
      for (const version of versions) {
        version.compatibility = await compatibilityForSource((rel) => readAt(version.hash, rel))
      }
      return answer(versions, fetched.length > limit, versions.length)
    }

    // A verdict filter cannot be pushed down to git: the candidates before this
    // page's matches must be judged and skipped one by one. The scan window
    // covers the skipped matches plus HISTORY_SCAN more candidates, and one
    // extra match is collected to answer "is there another page".
    const scanBudget = offset + HISTORY_SCAN
    const fetched = await listVersions(scanBudget + 1, range)
    /** @type {Array<Record<string, any>>} */
    const versions = []
    let matched = 0
    let scanned = 0
    let scanLimited = false
    for (const version of fetched) {
      if (versions.length > limit) break
      if (scanned >= scanBudget) {
        scanLimited = true
        break
      }
      scanned += 1
      const compatibility = await compatibilityForSource((rel) => readAt(version.hash, rel))
      if (!statuses.includes(compatibility.status)) continue
      matched += 1
      if (matched > offset) versions.push({ ...version, compatibility })
    }
    return answer(versions.slice(0, limit), versions.length > limit || scanLimited, scanned, scanLimited)
  }

  /**
   * The patch one version introduced, relative to the version it replaced.
   *
   * A version's diff is what its upload changed on this branch, so the commit
   * is compared with its first parent: the previous version for an upload, the
   * tip the merge landed on for a merge commit. A root commit has no parent and
   * every file it carries reads as added.
   *
   * Read-only and offline: the profile, the worktree and the branch pointer are
   * never touched. Only this profile's subtree is compared — the manifest at
   * the repository root describes the snapshot instead of being part of it —
   * and `--relative` keeps the paths in the patch profile-relative.
   *
   * @param {string} commit - a commit-ish from {@link history}.
   */
  async function versionDiff(commit) {
    const activeState = await readState()
    if (activeState.environment === undefined) {
      return {
        ok: false,
        action: 'versionDiff',
        blocked: 'no-environment',
        message: 'no environment is selected; create or choose one first',
      }
    }
    const config = await ensureRepo()
    const meta = { action: 'versionDiff', branch: config.branch }
    const wanted = String(commit ?? '').trim()
    if (wanted.length === 0) {
      return { ok: false, ...meta, blocked: 'unknown-version', message: 'no version was named' }
    }
    // Resolve to a full object name and use that: the argument comes from the
    // page, and a bare word git accepts as an option must never reach git.
    const resolved = await git(repoDir, ['rev-parse', '--verify', '--quiet', wanted + '^{commit}'], { allowFail: true })
    if (resolved.code !== 0) {
      return { ok: false, ...meta, blocked: 'unknown-version', message: 'the repository has no version ' + wanted }
    }
    const hash = resolved.stdout.trim()
    const version = await versionDetail(hash)
    const parents = await git(repoDir, ['rev-list', '--parents', '-n1', hash], { allowFail: true })
    const firstParent = parents.code === 0 ? parents.stdout.trim().split(/\s+/)[1] : undefined
    const scope = `profiles/${profileName}`
    // `--relative` both limits the diff to this profile and rewrites its paths,
    // so one profile's history never mixes with another's and the patch reads
    // `a/cordis.patch.yml` instead of `a/profiles/web/cordis.patch.yml`.
    const options = [
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      `--relative=${scope}`,
      '--src-prefix=a/',
      '--dst-prefix=b/',
    ]
    /** @param {readonly string[]} extra */
    const diff = (extra) =>
      git(
        repoDir,
        firstParent === undefined
          ? ['-c', 'core.quotepath=false', 'show', '--format=', ...options, ...extra, hash, '--', scope]
          : ['-c', 'core.quotepath=false', 'diff', ...options, ...extra, firstParent, hash, '--', scope],
        { allowFail: true },
      )
    const names = await diff(['--name-status'])
    const numbers = await diff(['--numstat'])
    if (names.code !== 0 || numbers.code !== 0) {
      return {
        ok: false,
        ...meta,
        blocked: 'version-unavailable',
        version,
        message: 'could not read version ' + version.short + ': '
          + failureLine(names.stderr || numbers.stderr, 'git diff failed'),
      }
    }
    /** @type {Map<string, { additions: number, deletions: number, binary: boolean }>} */
    const counts = new Map()
    let changedLines = 0
    for (const line of numbers.stdout.split('\n')) {
      if (line.trim().length === 0) continue
      const [added, removed, ...rest] = line.split('\t')
      const file = rest.join('\t')
      if (file.length === 0) continue
      // A binary file is `-\t-\tpath`: it has no line counts to report.
      const binary = added === '-' || removed === '-'
      const entry = {
        binary,
        additions: binary ? 0 : Number(added) || 0,
        deletions: binary ? 0 : Number(removed) || 0,
      }
      changedLines += entry.additions + entry.deletions
      counts.set(file, entry)
    }
    /** @type {Array<{ path: string, status: string, additions: number, deletions: number, binary: boolean }>} */
    const files = []
    for (const line of names.stdout.split('\n')) {
      if (line.trim().length === 0) continue
      const fields = line.split('\t')
      if (fields.length < 2) continue
      const file = fields[fields.length - 1]
      const letter = fields[0].slice(0, 1)
      const status = letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified'
      const entry = counts.get(file) ?? { additions: 0, deletions: 0, binary: false }
      files.push({ path: file, status, ...entry })
    }
    const summary = {
      ok: true,
      ...meta,
      version,
      base: firstParent === undefined ? undefined : { hash: firstParent, short: firstParent.slice(0, 7) },
      files,
    }
    if (files.length === 0) {
      return { ...summary, patch: '', truncated: false, message: 'no changes in this version' }
    }
    // Decide on the counts before asking for the patch: a huge data tree must
    // not be materialised just to be thrown away.
    if (changedLines > DIFF_PATCH_MAX_LINES) {
      return {
        ...summary,
        patch: '',
        truncated: true,
        message: files.length + ' file(s) changed; the diff is too large to show',
      }
    }
    const patched = await diff(['--patch', '--unified=3'])
    if (patched.code !== 0) {
      return {
        ok: false,
        ...meta,
        blocked: 'version-unavailable',
        version,
        message: 'could not read version ' + version.short + ': ' + failureLine(patched.stderr, 'git diff failed'),
      }
    }
    const whole = patched.stdout
    const truncated = whole.length > DIFF_PATCH_MAX_CHARS
    return {
      ...summary,
      patch: truncated ? whole.slice(0, DIFF_PATCH_MAX_CHARS) : whole,
      truncated,
      message: files.length + ' file(s) changed',
    }
  }

  /**
   * Write one earlier version of the configuration to this device.
   *
   * The version is read from its own commit through a temporary detached
   * worktree, so neither the branch tip nor the sync worktree moves: an upload
   * afterwards still records this device's current state, and the history stays
   * a linear record of what was uploaded when.
   *
   * Mirroring follows a download: a configuration file the version does not
   * carry is removed, and a data path follows the version's manifest. The
   * profile is backed up first, so `rollback` undoes a restore exactly like it
   * undoes a download. The sync anchors are deliberately left alone — the
   * profile no longer matches the branch tip, so the next download should
   * report the difference instead of silently overwriting the restored state.
   *
   * @param {string} commit - a commit-ish from {@link history}.
   * @param {{ dryRun?: boolean, confirm?: boolean, force?: boolean, acceptCompatibility?: boolean,
   *   withPatch?: boolean,
   *   installRunner?: () => Promise<{ ok: boolean, log?: string }> }} [options]
   */
  async function restoreVersion(commit, options = {}) {
    const activeState = await readState()
    if (activeState.environment === undefined) return await noEnvironment('restore')
    const config = await ensureRepo()
    const base = { action: 'restore', branch: config.branch }
    /** @param {string} blocked @param {string} message @param {Record<string, unknown>} [extra] */
    const refuse = async (blocked, message, extra = {}) => {
      const result = { ok: false, ...base, ...extra, blocked, message }
      await recordRun('restore', result)
      return result
    }

    const wanted = String(commit ?? '').trim()
    if (wanted.length === 0) return await refuse('unknown-version', 'no version was named')
    const resolved = await git(repoDir, ['rev-parse', '--verify', '--quiet', wanted + '^{commit}'], { allowFail: true })
    if (resolved.code !== 0) return await refuse('unknown-version', 'the repository has no version ' + wanted)
    const hash = resolved.stdout.trim()
    const ancestor = await hasCommit(repoDir)
      ? await git(repoDir, ['merge-base', '--is-ancestor', hash, 'HEAD'], { allowFail: true })
      : { code: 1 }
    if (ancestor.code !== 0) {
      return await refuse(
        'not-in-history',
        'version ' + hash.slice(0, 7) + ' is not in the history of ' + config.branch + '; download the branch before restoring it',
        { version: { hash, short: hash.slice(0, 7) } },
      )
    }

    const version = await versionDetail(hash)
    const staging = path.join(
      stateDir,
      'versions',
      Date.now().toString(36) + '-' + process.pid + '-' + Math.random().toString(36).slice(2, 8),
    )
    await ensureDir(path.dirname(staging))
    const added = await git(repoDir, ['worktree', 'add', '--detach', '--quiet', staging, hash], { allowFail: true })
    if (added.code !== 0) {
      return await refuse(
        'version-unavailable',
        'could not read version ' + version.short + ': ' + failureLine(added.stderr, 'git worktree failed'),
        { version },
      )
    }
    /** Absolute path of a repository-relative path inside the staged version. */
    const staged = (rel) => path.join(staging, ...rel.split('/'))

    try {
      const manifest = readJson(await readOptional(path.join(staging, MANIFEST_FILE)))
      const carriesSnapshot = manifest !== undefined
        || (await readOptional(staged(repoRel('package.json')))) !== undefined
      if (!carriesSnapshot) {
        return await refuse('no-snapshot', 'version ' + version.short + ' carries no configuration snapshot', { version })
      }

      /** @type {Array<Record<string, any>>} */
      const rows = []
      for (const file of SYNCED_FILES) {
        const rel = repoRel(file)
        const versioned = await readOptional(staged(rel))
        const local = await readOptional(profilePath(file))
        let status = 'same'
        if (versioned !== undefined && local === undefined) status = 'remote-only'
        else if (versioned === undefined && local !== undefined) status = 'local-only'
        else if (versioned !== local) status = 'modified'
        rows.push({ file, rel, status, localSha: local === undefined ? undefined : sha(local) })
      }

      const notes = []
      const dataEntries = manifest?.data !== null && typeof manifest?.data === 'object' ? manifest.data : {}
      for (const [key, entry] of Object.entries(dataEntries)) {
        let absolute
        try {
          absolute = dataAbsPath(home, key)
        } catch {
          notes.push(key + ': the version names a path outside the Harness home; it was skipped')
          continue
        }
        const digest = await hashPath(staged(repoRel('data/' + key))).catch(() => undefined)
        if (digest === undefined) {
          notes.push(key + ': the version manifest names it but its tree does not carry it')
          continue
        }
        const local = await hashPath(absolute).catch(() => undefined)
        const status = local === undefined
          ? 'remote-only'
          : local.sha256 === digest.sha256 ? 'same' : 'modified'
        rows.push({
          file: key,
          rel: repoRel('data/' + key),
          kind: 'data',
          dataKind: entry?.kind === 'directory' || digest.kind === 'directory' ? 'directory' : 'file',
          status,
          localSha: local?.sha256,
          warnings: warningsFor(key),
        })
      }

      const pending = rows
        .filter((row) => row.status !== 'same')
        .map((row) => ({ ...row, operation: row.status === 'local-only' ? 'delete' : 'write' }))
      const state = await readState()
      const anchored = Object.keys(state.lastApplied).length > 0
      const drift = anchored
        ? pending
            .filter((row) => row.status !== 'remote-only')
            .filter((row) => !INSTALL_MANAGED_FILES.includes(row.file))
            .filter((row) => state.lastApplied[row.rel] === undefined || state.lastApplied[row.rel] !== row.localSha)
            .map((row) => ({ file: row.file, rel: row.rel, operation: row.operation }))
        : []
      const willWrite = pending.filter((row) => row.operation !== 'delete').map((row) => row.file)
      const willDelete = pending.filter((row) => row.operation === 'delete').map((row) => row.file)
      const compatibility = await compatibilityForSource((rel) => readOptional(staged(rel)))
      // The staged tree is already on disk, so the preview can show what the
      // restore would write without a second worktree.
      const changes = options.withPatch === true ? await buildChangeSet(pending, staged, notes) : undefined
      const summary = {
        ...base,
        version,
        diff: rows,
        pending,
        willWrite,
        willDelete,
        drift,
        notes,
        compatibility,
        ...(changes === undefined ? {} : { changes }),
      }

      if (options.dryRun === true) {
        return {
          ok: true,
          ...summary,
          dryRun: true,
          message: pending.length === 0
            ? 'this device already matches that version'
            : pending.length + ' file(s) would be restored',
        }
      }
      if (pending.length === 0) {
        const result = {
          ok: true,
          ...summary,
          applied: [],
          removed: [],
          message: 'this device already matches that version',
        }
        await recordRun('restore', result)
        return result
      }
      const compatibilityChangesPlugins = pending.some(
        (row) => row.file === 'package.json' || row.file === 'pnpm-lock.yaml',
      )
      if (compatibility.status === 'conflict' && compatibilityChangesPlugins && options.acceptCompatibility !== true) {
        const result = {
          ok: false,
          ...summary,
          blocked: 'compatibility',
          reason: 'incompatible-plugins',
          message: 'version ' + version.short + ' names plugins this DSH does not accept; confirm to force the restore',
        }
        await recordRun('restore', result)
        return result
      }
      if (options.confirm !== true && options.force !== true) {
        const result = {
          ok: false,
          ...summary,
          blocked: 'confirm',
          reason: 'restore',
          message: 'restoring an older version replaces the configuration of this device; confirm to continue',
        }
        await recordRun('restore', result)
        return result
      }

      // A backup point is recorded before the first byte changes, exactly like a
      // download, so the restore itself is undoable.
      const point = await createRollbackPoint('restore', pending)
      await pushRollbackPoint(point)

      const applied = []
      const removed = []
      for (const row of pending) {
        if (row.kind === 'data') {
          const restored = await restorePath(staged(row.rel), dataAbsPath(home, row.file), row.dataKind ?? 'file')
          applied.push({ file: row.file, status: 'written', kind: 'data', removed: restored.removed })
          continue
        }
        const target = profilePath(row.file)
        const versioned = row.operation === 'delete' ? undefined : await readOptional(staged(row.rel))
        if (versioned === undefined) {
          if (await exists(target)) {
            await rm(target, { force: true })
            removed.push(row.file)
          }
          continue
        }
        await ensureDir(path.dirname(target))
        const temporary = target + '.' + process.pid + '.tmp'
        await writeFile(temporary, versioned, 'utf8')
        await rename(temporary, target)
        applied.push({ file: row.file, status: 'written' })
      }

      /** @type {{ ok: boolean, log?: string } | undefined} */
      let install
      const needsInstall = applied.some((entry) => entry.file === 'package.json' || entry.file.startsWith('pnpm-'))
      if (typeof options.installRunner === 'function' && needsInstall) {
        install = await options.installRunner()
        if (!install.ok) trace('profile install after restore failed: ' + (install.log ?? ''))
      }

      const result = {
        ok: true,
        ...summary,
        applied,
        removed,
        backupDir: point.dir,
        rollbackPoint: { id: point.id, createdAt: point.createdAt },
        install,
        restartRequired: applied.length > 0 || removed.length > 0,
        message: 'restored ' + applied.length + ' file(s) from version ' + version.short
          + (removed.length > 0 ? ', removed ' + removed.length + ' file(s)' : ''),
      }
      await recordRun('restore', result)
      return result
    } finally {
      await git(repoDir, ['worktree', 'remove', '--force', staging], { allowFail: true })
      await rm(staging, { recursive: true, force: true })
    }
  }

  /** The known environments as the page displays them. */
  function environmentList(state) {
    return state.environments.map((environment) => environmentView(environment, state.currentEnvironment))
  }

  /**
   * Files that differ between the profile and the current environment's tip.
   *
   * This is the "you have work that is not uploaded" question a switch asks
   * before leaving a channel. A channel with no snapshot yet has no baseline,
   * so switching away from it cannot lose a comparison, and the answer is empty.
   */
  async function pendingForCurrent(state) {
    if (state.environment === undefined) return []
    try {
      if (!(await exists(repoDir)) || !(await isRepo(repoDir))) return []
      if (!(await repositoryHasSnapshot())) return []
      const rows = await diffAgainstRepo()
      // A lockfile rewrite is an install artifact, not work a person would
      // upload before switching; it is exempt from drift for the same reason.
      return rows
        .filter((row) => row.status !== 'same')
        .filter((row) => !INSTALL_MANAGED_FILES.includes(row.file))
    } catch {
      return []
    }
  }

  /**
   * The answer a switch or a creation gives when the outgoing channel has
   * unuploaded work. The onUnsynced option is the reader's explicit choice:
   * upload first, or leave the edits on this device and switch anyway (nothing
   * is deleted).
   */
  async function switchGuard(state, action, onUnsynced) {
    const pending = await pendingForCurrent(state)
    if (pending.length === 0 || onUnsynced === 'discard') return undefined
    const rows = pending.map((row) => ({ file: row.file, status: row.status }))
    if (onUnsynced === 'upload') {
      const uploaded = await push({ tryPush: true })
      if (uploaded.ok === false) {
        return {
          ok: false,
          action,
          blocked: 'upload-failed',
          pending: rows,
          upload: uploaded,
          message: 'the upload before switching failed: ' + String(uploaded.message ?? ''),
        }
      }
      return undefined
    }
    return {
      ok: false,
      action,
      blocked: 'unsynced',
      environment: environmentView(state.environment, state.currentEnvironment),
      pending: rows,
      message: rows.length + ' file(s) are not uploaded in the current environment',
    }
  }

  /** Local branch names in the current worktree. */
  async function localBranchNames() {
    const { code, stdout } = await git(repoDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { allowFail: true })
    return code === 0 ? stdout.split('\n').map((line) => line.trim()).filter(Boolean) : []
  }

  /**
   * Create a named environment without selecting it.
   *
   * The branch is the one the reader named, or, when they named none, one
   * generated from the display name inside the reserved env/ namespace. A
   * conflict with an existing environment, a local branch, or a remote branch is
   * refused with the branch name in the message: silently picking another name
   * would point the user at a channel they did not name. A named branch that is
   * not a usable git ref is refused before anything is read or written.
   *
   * Selecting the new channel is the caller's next decision, not a side effect
   * of creating it: the page asks first, and `switchEnvironment` is what moves
   * the reader (with its question about unuploaded edits).
   *
   * @param {{ name?: string, branch?: string }} [options]
   */
  async function createEnvironment(options = {}) {
    const state = await activateEnvironment()
    const normalized = normalizeEnvironmentName(options.name)
    if (normalized.ok !== true) {
      return { ok: false, action: 'createEnvironment', blocked: normalized.code, message: normalized.message }
    }
    const choice = resolveEnvironmentBranch(normalized.name, options.branch)
    if (choice.ok !== true) {
      return { ok: false, action: 'createEnvironment', blocked: 'invalid-branch', branch: choice.branch, message: choice.message }
    }
    const named = environmentWithName(state.environments, normalized.name)
    if (named !== undefined) {
      return {
        ok: false,
        action: 'createEnvironment',
        blocked: 'name-conflict',
        message: 'an environment named "' + normalized.name + '" already exists (' + named.branch + ')',
      }
    }
    const branch = choice.branch
    const registered = environmentWithBranch(state.environments, branch)
    if (registered !== undefined) {
      return {
        ok: false,
        action: 'createEnvironment',
        blocked: 'branch-conflict',
        branch,
        message: 'the branch ' + branch + ' already belongs to an environment',
      }
    }
    await ensureRepo().catch(() => undefined)
    if ((await localBranchNames()).some((name) => name.toLowerCase() === branch.toLowerCase())) {
      return {
        ok: false,
        action: 'createEnvironment',
        blocked: 'branch-conflict',
        branch,
        message: 'the local repository already has a branch named ' + branch,
      }
    }
    const notes = []
    const backend = backendOf(state.config)
    let remoteNames = []
    let reachable = false
    if (remoteConfigured(state.config)) {
      if (backend === 'webdav') {
        try {
          const listed = await listWebdavTargets(webdavConnection(state.config, branch))
          reachable = true
          remoteNames = listed.targets.map((target) => target.name)
        } catch (error) {
          trace(`could not list the remote channels: ${error.message}`)
        }
      } else {
        const probe = await gitBackend.listBranches(repoDir)
        reachable = probe.reachable
        remoteNames = probe.heads
      }
    }
    if (!reachable) {
      notes.push('the remote could not be checked for a branch with this name')
    } else if (remoteNames.some((name) => name.toLowerCase() === branch.toLowerCase())) {
      return {
        ok: false,
        action: 'createEnvironment',
        blocked: 'branch-conflict',
        branch,
        message: 'the remote already has a branch named ' + branch,
      }
    }

    const environment = {
      id: branch,
      name: normalized.name,
      branch,
      createdAt: new Date().toISOString(),
      builtin: false,
    }
    const environments = [...state.environments, environment]
    // Creating adds a channel to the list; the page then asks whether to switch
    // to it, so this write never moves the reader onto another branch.
    const environmentState = {
      [environment.id]: {
        dataPaths: state.config.dataPaths,
        lastApplied: {},
        rollbackPoints: [],
        pendingUploadAt: null,
      },
    }
    await writeState({ environments, environmentState })
    trace('created environment ' + environment.name + ' on ' + branch)
    return {
      ok: true,
      action: 'createEnvironment',
      environment: environmentView(environment, state.currentEnvironment),
      environments: environments.map((entry) => environmentView(entry, state.currentEnvironment)),
      branch,
      notes,
      message: 'created the environment ' + environment.name + ' on ' + branch,
    }
  }

  /**
   * Make one known environment current.
   *
   * Switching never uploads on its own: it either runs the upload the reader
   * asked for, or leaves the outgoing edits on this device, and it clears both
   * channels' auto-upload deadlines so the new channel does not inherit a due
   * upload.
   *
   * @param {{ id?: string, onUnsynced?: 'upload' | 'discard' }} [options]
   */
  async function switchEnvironment(options = {}) {
    const state = await activateEnvironment()
    const wanted = String(options.id ?? '').trim()
    const target = environmentById(state.environments, wanted)
    if (target === undefined) {
      return {
        ok: false,
        action: 'switchEnvironment',
        blocked: 'unknown-environment',
        message: 'no environment is named "' + wanted + '"',
      }
    }
    if (state.currentEnvironment === target.id) {
      return {
        ok: true,
        action: 'switchEnvironment',
        changed: false,
        environment: environmentView(target, target.id),
        environments: state.environments.map((entry) => environmentView(entry, target.id)),
        message: 'that environment is already selected',
      }
    }
    const guard = await switchGuard(state, 'switchEnvironment', options.onUnsynced)
    if (guard !== undefined) return guard
    const environmentState = {
      [target.id]: { pendingUploadAt: null },
      ...(state.currentEnvironment === null ? {} : { [state.currentEnvironment]: { pendingUploadAt: null } }),
    }
    await writeState({ currentEnvironment: target.id, environmentState })
    trace('switched to environment ' + target.id)
    return {
      ok: true,
      action: 'switchEnvironment',
      changed: true,
      environment: environmentView(target, target.id),
      environments: state.environments.map((entry) => environmentView(entry, target.id)),
      message: 'switched to ' + (target.name || target.branch),
    }
  }

  /**
   * Rename an environment's display name. The branch, its history, and its
   * remote are untouched.
   *
   * @param {{ id?: string, name?: string }} [options]
   */
  async function renameEnvironment(options = {}) {
    const state = await readState()
    const environment = environmentById(state.environments, String(options.id ?? '').trim())
    if (environment === undefined) {
      return { ok: false, action: 'renameEnvironment', blocked: 'unknown-environment', message: 'that environment does not exist' }
    }
    const normalized = normalizeEnvironmentName(options.name)
    if (normalized.ok !== true) {
      return { ok: false, action: 'renameEnvironment', blocked: normalized.code, message: normalized.message }
    }
    const conflict = environmentWithName(state.environments, normalized.name, environment.id)
    if (conflict !== undefined) {
      return {
        ok: false,
        action: 'renameEnvironment',
        blocked: 'name-conflict',
        message: 'an environment named "' + normalized.name + '" already exists',
      }
    }
    const renamed = { ...environment, name: normalized.name }
    await writeState({ environments: state.environments.map((entry) => (entry.id === environment.id ? renamed : entry)) })
    return {
      ok: true,
      action: 'renameEnvironment',
      environment: environmentView(renamed, state.currentEnvironment),
      message: 'renamed the environment to ' + renamed.name,
    }
  }

  /**
   * Forget an environment.
   *
   * The remote branch is kept unless the reader explicitly asks for it to be
   * deleted: the snapshot may be the only copy of another device's
   * configuration, so removing it is never implied by "remove this environment
   * from this page". Deleting the current environment returns the page to the
   * unselected state.
   *
   * @param {{ id?: string, confirm?: boolean, deleteRemote?: boolean }} [options]
   */
  async function deleteEnvironment(options = {}) {
    const state = await activateEnvironment()
    const environment = environmentById(state.environments, String(options.id ?? '').trim())
    if (environment === undefined) {
      return { ok: false, action: 'deleteEnvironment', blocked: 'unknown-environment', message: 'that environment does not exist' }
    }
    if (options.confirm !== true) {
      return {
        ok: false,
        action: 'deleteEnvironment',
        blocked: 'confirm',
        environment: environmentView(environment, state.currentEnvironment),
        message: 'removing an environment needs a confirmation',
      }
    }
    const environments = state.environments.filter((entry) => entry.id !== environment.id)
    const currentEnvironment = state.currentEnvironment === environment.id ? null : state.currentEnvironment
    const notes = []
    let remoteDeleted = false
    const backend = backendOf(state.config)
    const channelLabel = remoteChannelLabel(state.config, environment.branch)
    if (options.deleteRemote === true) {
      if (!remoteConfigured(state.config)) {
        notes.push('no remote is configured, so nothing was deleted remotely')
      } else if (backend === 'webdav') {
        try {
          const removal = await deleteWebdavTarget(webdavConnection(state.config, environment.branch), environment.branch)
          remoteDeleted = removal.ok === true
          notes.push(remoteDeleted ? 'deleted ' + channelLabel : 'could not delete ' + channelLabel)
        } catch (error) {
          notes.push('could not delete ' + channelLabel + ': ' + error.message)
        }
      } else {
        const removal = await gitBackend.deleteBranch(repoDir, environment.branch)
        remoteDeleted = removal.ok === true
        notes.push(
          remoteDeleted
            ? 'deleted ' + channelLabel
            : 'could not delete ' + channelLabel + ': ' + (removal.error ?? 'unknown error'),
        )
      }
    } else {
      notes.push(channelLabel + ' was kept')
    }
    const bucket = state.environmentState[environment.id]
    await writeState({ environments, currentEnvironment, environmentState: { [environment.id]: null } })
    const worktree = path.join(stateDir, ...worktreeSegments(environment))
    await rm(worktree, { recursive: true, force: true }).catch(() => undefined)
    for (const point of bucket?.rollbackPoints ?? []) {
      if (typeof point?.dir === 'string' && point.environment?.id === environment.id) {
        await rm(point.dir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    trace('deleted environment ' + environment.id)
    return {
      ok: true,
      action: 'deleteEnvironment',
      deleted: environmentView(environment, state.currentEnvironment),
      environments: environments.map((entry) => environmentView(entry, currentEnvironment)),
      currentEnvironment,
      environment: currentEnvironment === null
        ? null
        : environmentView(environmentById(environments, currentEnvironment), currentEnvironment),
      remoteDeleted,
      notes,
      message: 'removed the environment ' + (environment.name || environment.branch),
    }
  }

  /**
   * Delete a remote channel this device has not joined.
   *
   * A channel that is registered here belongs to `deleteEnvironment`, which
   * also decides what happens to the local copy; this action only ever touches
   * the remote branch. It refuses a branch registered here so there is one
   * owner per deletion, and it keeps the confirmation mandatory: the branch may
   * be the only copy of another device's configuration, and nothing on this
   * device is left behind to tell the reader what was there.
   *
   * @param {{ branch?: string, confirm?: boolean }} [options]
   */
  async function deleteRemoteEnvironment(options = {}) {
    const state = await activateEnvironment()
    const branch = String(options.branch ?? '').trim()
    if (!isUsableBranchName(branch)) {
      return { ok: false, action: 'deleteRemoteEnvironment', blocked: 'unknown-environment', message: 'no environment branch was named' }
    }
    if (environmentWithBranch(state.environments, branch) !== undefined) {
      return {
        ok: false,
        action: 'deleteRemoteEnvironment',
        blocked: 'known-environment',
        branch,
        message: 'this environment is on this device; remove it here to decide about its remote branch',
      }
    }
    if (!remoteConfigured(state.config)) {
      return { ok: false, action: 'deleteRemoteEnvironment', blocked: 'not-configured', branch, message: 'configure a remote first' }
    }
    if (options.confirm !== true) {
      return { ok: false, action: 'deleteRemoteEnvironment', blocked: 'confirm', branch, message: 'deleting the remote channel needs a confirmation' }
    }
    await ensureRepo().catch(() => undefined)
    const backend = backendOf(state.config)
    const channelLabel = remoteChannelLabel(state.config, branch)
    let removal
    if (backend === 'webdav') {
      try {
        removal = await deleteWebdavTarget(webdavConnection(state.config, branch), branch)
      } catch (error) {
        removal = { ok: false, error: error.message }
      }
    } else {
      removal = await gitBackend.deleteBranch(repoDir, branch)
    }
    if (removal.ok !== true) {
      return {
        ok: false,
        action: 'deleteRemoteEnvironment',
        blocked: 'push-failed',
        branch,
        message: 'could not delete ' + channelLabel + ': ' + (removal.error ?? 'unknown error'),
      }
    }
    trace('deleted remote environment branch ' + branch)
    return {
      ok: true,
      action: 'deleteRemoteEnvironment',
      branch,
      remoteDeleted: true,
      notes: ['deleted ' + channelLabel],
      message: 'deleted ' + channelLabel,
    }
  }

  /**
   * The remote channels that carry a snapshot of this profile.
   *
   * A branch counts when it carries profiles/<profile>/package.json; its
   * display name comes from the environment section of the snapshot manifest,
   * so an old channel (uploaded before environments existed) shows as the
   * default one instead of forcing the reader to interpret a branch name.
   */
  /** One remote channel row, before the per-device verdict is added. */
  function discoveredRow(state, branch, { name, createdAt, device, commit, at }) {
    const publishedName = typeof name === 'string' ? name : ''
    const known = environmentWithBranch(state.environments, branch)
    // A remote channel that publishes a name this device already uses cannot be
    // registered as it stands: two environments sharing one name make every
    // later lookup (rename, remove, the patch `environment` key) pick the first
    // one silently. The row is still listed with that verdict, so the page can
    // refuse it before the reader presses anything.
    const clash = known === undefined ? environmentWithName(state.environments, publishedName) : undefined
    return {
      id: branch,
      branch,
      name: publishedName,
      createdAt: typeof createdAt === 'string' ? createdAt : null,
      device: typeof device === 'string' ? device : undefined,
      commit,
      at,
      known: known !== undefined,
      nameConflict: clash !== undefined,
    }
  }

  async function discoverEnvironments() {
    const state = await activateEnvironment()
    const backend = backendOf(state.config)
    if (!remoteConfigured(state.config)) {
      return {
        ok: false,
        action: 'discover',
        blocked: 'not-configured',
        message: 'configure a remote before looking for environments',
      }
    }
    await ensureRepo().catch(() => undefined)

    if (backend === 'webdav') {
      let listed
      try {
        listed = await listWebdavTargets(webdavConnection(state.config, state.branch))
      } catch (error) {
        return {
          ok: false,
          action: 'discover',
          blocked: error.blocked ?? 'unreachable',
          environments: [],
          message: error.message,
        }
      }
      const truncated = listed.targets.length > DISCOVERY_BRANCH_MAX
      const candidates = (truncated
        ? listed.targets.filter((target) => target.name.startsWith(ENVIRONMENT_BRANCH_PREFIX) || target.name === state.config.branch)
        : listed.targets
      ).slice(0, DISCOVERY_BRANCH_MAX)
      const environments = candidates.map((target) => {
        const manifest = target.manifest
        const published = manifest?.environment !== null
          && typeof manifest?.environment === 'object'
          && !Array.isArray(manifest.environment)
          ? manifest.environment
          : undefined
        return discoveredRow(state, target.name, {
          name: typeof published?.name === 'string' ? published.name : '',
          createdAt: typeof published?.createdAt === 'string' ? published.createdAt : null,
          device: typeof manifest?.device === 'string' ? manifest.device : undefined,
          commit: typeof target.indexSha === 'string' ? target.indexSha.slice(0, 7) : undefined,
          at: typeof target.updatedAt === 'string' ? target.updatedAt : undefined,
        })
      })
      return {
        ok: true,
        action: 'discover',
        environments,
        scanned: environments.length,
        truncated,
        message: environments.length + ' environment(s) found',
      }
    }

    const probe = await gitBackend.listBranches(repoDir)
    if (!probe.reachable) {
      return {
        ok: false,
        action: 'discover',
        blocked: 'unreachable',
        environments: [],
        message: 'cannot reach the remote: ' + (probe.detail || 'no answer'),
      }
    }
    const truncated = probe.heads.length > DISCOVERY_BRANCH_MAX
    const candidates = (truncated
      ? probe.heads.filter((branch) => branch.startsWith(ENVIRONMENT_BRANCH_PREFIX) || branch === state.config.branch)
      : probe.heads
    ).slice(0, DISCOVERY_BRANCH_MAX)
    if (candidates.length === 0) {
      return { ok: true, action: 'discover', environments: [], scanned: 0, truncated: false, message: 'the remote carries no branch' }
    }
    const fetched = await gitBackend.fetchAllBranches(repoDir)
    if (fetched.ok !== true) {
      return {
        ok: false,
        action: 'discover',
        blocked: 'unreachable',
        environments: [],
        message: 'could not read the remote branches: ' + (fetched.error ?? 'fetch failed'),
      }
    }
    const environments = []
    let scanned = 0
    for (const branch of candidates) {
      scanned += 1
      const ref = 'origin/' + branch
      if ((await readAt(ref, repoRel('package.json'))) === undefined) continue
      const manifest = readJson(await readAt(ref, MANIFEST_FILE))
      const published = manifest?.environment !== null
        && typeof manifest?.environment === 'object'
        && !Array.isArray(manifest.environment)
        ? manifest.environment
        : undefined
      const publishedName = typeof published?.name === 'string' ? published.name : ''
      const commit = await git(repoDir, ['rev-parse', '--short=7', ref], { allowFail: true })
      const at = await git(repoDir, ['log', '-1', '--format=%cI', ref], { allowFail: true })
      environments.push(discoveredRow(state, branch, {
        name: publishedName,
        createdAt: published?.createdAt,
        device: typeof manifest?.device === 'string' ? manifest.device : undefined,
        commit: commit.code === 0 ? commit.stdout.trim() : undefined,
        at: at.code === 0 ? at.stdout.trim() : undefined,
      }))
    }
    return {
      ok: true,
      action: 'discover',
      environments,
      scanned,
      truncated,
      message: environments.length + ' environment(s) found',
    }
  }

  /**
   * Register one discovered remote branch as an environment, without selecting it.
   *
   * Joining and switching are separate actions: a reader who only wants to make
   * a channel available on this device should not find the page reading another
   * branch afterwards, and the switch — with its question about unuploaded edits
   * — stays in the one control that has always meant "act on this channel".
   *
   * The display name is read from the remote again rather than trusted from the
   * page: the discovery list is network content, and the local registration is
   * what the settings keep.
   *
   * @param {{ branch?: string }} [options]
   */
  async function joinEnvironment(options = {}) {
    const state = await activateEnvironment()
    const wanted = String(options.branch ?? '').trim()
    if (!isUsableBranchName(wanted)) {
      return { ok: false, action: 'joinEnvironment', blocked: 'unknown-environment', message: 'no environment branch was named' }
    }
    const existing = environmentWithBranch(state.environments, wanted)
    if (existing !== undefined) {
      return {
        ok: true,
        action: 'joinEnvironment',
        alreadyKnown: true,
        environment: environmentView(existing, state.currentEnvironment),
        environments: state.environments.map((entry) => environmentView(entry, state.currentEnvironment)),
        branch: wanted,
        message: 'this device already has the environment ' + (existing.name || existing.branch),
      }
    }
    const discovery = await discoverEnvironments()
    if (discovery.ok !== true) return { ...discovery, action: 'joinEnvironment' }
    const found = discovery.environments.find((entry) => entry.branch === wanted)
    if (found === undefined) {
      return {
        ok: false,
        action: 'joinEnvironment',
        blocked: 'not-found',
        message: 'the remote has no configuration snapshot on ' + wanted,
      }
    }
    const name = String(found.name ?? '').trim()
    if (name !== '') {
      const clash = environmentWithName(state.environments, name)
      if (clash !== undefined) {
        return {
          ok: false,
          action: 'joinEnvironment',
          blocked: 'name-conflict',
          message: 'this device already has an environment named "' + name + '"; rename it before joining ' + wanted,
        }
      }
    }
    const environment = {
      id: wanted,
      name,
      branch: wanted,
      createdAt: found.createdAt ?? new Date().toISOString(),
      builtin: false,
    }
    const environments = [...state.environments, environment]
    // The current channel keeps everything it had: joining adds a registration,
    // it does not move the reader onto another branch or reset a countdown.
    await writeState({
      environments,
      environmentState: {
        [environment.id]: {
          dataPaths: state.config.dataPaths,
          lastApplied: {},
          rollbackPoints: [],
          pendingUploadAt: null,
        },
      },
    })
    return {
      ok: true,
      action: 'joinEnvironment',
      alreadyKnown: false,
      environment: environmentView(environment, state.currentEnvironment),
      environments: environments.map((entry) => environmentView(entry, state.currentEnvironment)),
      branch: wanted,
      message: 'joined the environment ' + (name || wanted) + '; switch to it to start using it',
    }
  }

  /** Cheap, offline status snapshot for the settings page. */
  async function status() {
    const state = await activateEnvironment()
    const environment = state.environment
    if (environment === undefined) repoDir = path.join(stateDir, ...worktreeSegments({ builtin: true }))
    else await ensureRepo().catch(() => undefined)
    const diff = environment === undefined ? [] : await diffAgainstRepo().catch(() => [])
    const dirty = environment === undefined ? false : await isDirty().catch(() => false)
    // Local knowledge only: whether *a* snapshot was ever fetched. An empty
    // repository leaves it false, which is how the page tells "nothing to apply"
    // apart from "nothing has been uploaded yet".
    const hasSnapshot = environment === undefined ? false : await repositoryHasSnapshot().catch(() => false)
    const compatibility = hasSnapshot
      ? await compatibilityForSource((rel) => readAt('HEAD', rel))
      : undefined
    const backend = backendOf(state.config)
    const capabilities = backendCapabilities(backend)
    // Without a selected environment there is no worktree to ask; a removed one
    // must not turn the status call into an error.
    const latest = environment === undefined ? undefined : await gitBackend.latestCommit(repoDir)
    const remote = environment === undefined ? false : remoteConfigured(state.config)
    let ahead = 0
    let behind = 0
    if (remote && capabilities.aheadBehind === true) {
      const counts = await gitBackend.counts(repoDir, state.branch)
      ahead = counts.ahead
      behind = counts.behind
    }
    return {
      ok: true,
      action: 'status',
      profile: profileName,
      profileDir,
      repoDir,
      device: deviceId,
      config: publicConfig(state.config),
      backend,
      capabilities,
      remoteTarget: displayTarget(state.config, state.branch),
      dataPaths: environment === undefined ? [] : await dataStatus(),
      knownData: await describeKnownDataPaths(
        home,
        profileName,
        installedPackages(readJson(await readOptional(profilePath('package.json')).catch(() => undefined))),
      ),
      remote,
      branch: state.branch,
      environment: environment === undefined ? null : environmentView(environment, state.currentEnvironment),
      environments: environmentList(state),
      dirty,
      ahead,
      behind,
      head: latest === undefined ? undefined : `${latest.short} ${latest.subject}`.trim(),
      diff,
      lastRun: state.lastRun,
      files: SYNCED_FILES,
      synced: Object.keys(state.lastApplied).length > 0,
      hasSnapshot,
      compatibility,
      // Compared against a repository that actually holds a snapshot; otherwise
      // "extra beyond the repository" would just mean "no repository".
      ownConfig: hasSnapshot ? await localOwnConfiguration() : undefined,
      rollback: state.rollbackPoints[0] === undefined
        ? undefined
        : {
            id: state.rollbackPoints[0].id,
            createdAt: state.rollbackPoints[0].createdAt,
            dir: state.rollbackPoints[0].dir,
            environment: state.rollbackPoints[0].environment ?? null,
            files: state.rollbackPoints[0].files.map((entry) => entry.file),
            remaining: state.rollbackPoints.length,
          },
    }
  }

  /**
   * Persist a configuration patch and re-point the remote.
   *
   * The branch key is the branch of the inherited environment. Before
   * environments existed it was the channel itself; it stays accepted so an
   * existing patch row keeps working, and while the inherited channel is the
   * only one it still means "rename that channel". Once another environment
   * exists, changing it here would silently move a different channel, so it is
   * refused instead.
   */
  async function saveConfig(patch) {
    const state = await readState()
    const {
      debounceMs: legacyMs,
      uploadIntervalValue,
      uploadIntervalUnit,
      webdavPassword,
      backend,
      webdavUrl,
      webdavUsername,
      ...rest
    } = patch
    const next = { ...state.config, ...rest }
    // An address the caller did not name keeps its stored value: switching to
    // WebDAV must not erase the git remote saved earlier.
    next.repoUrl = String(patch.repoUrl === undefined ? state.config.repoUrl : patch.repoUrl ?? '').trim()
    // Only fields the caller actually names are replaced: a partial save (for
    // example adding a data path) must never reset the backend.
    if (backend !== undefined) next.backend = normalizeBackend(backend)
    // A URL is only validated when it is being changed; an existing address is
    // sanitised on read so a stored value can never break the settings page.
    if (webdavUrl !== undefined) next.webdavUrl = validateWebdavUrl(webdavUrl)
    else next.webdavUrl = sanitizeUrl(next.webdavUrl)
    if (webdavUsername !== undefined) next.webdavUsername = String(webdavUsername ?? '').trim()
    // The password never travels back out: an absent key keeps the stored one,
    // an empty string clears it.
    if (webdavPassword === undefined) next.webdavPassword = state.config.webdavPassword ?? ''
    else next.webdavPassword = String(webdavPassword ?? '')
    const requestedBranch = String(next.branch ?? state.config.branch ?? 'main').trim() || 'main'
    if (!isUsableBranchName(requestedBranch)) {
      throw new Error('"' + requestedBranch + '" is not a usable branch name')
    }
    // A patch naming either key applies both; a patch naming neither keeps the
    // stored schedule, so a partial save (adding a data path) cannot reset it.
    const named = uploadIntervalValue !== undefined || uploadIntervalUnit !== undefined
    Object.assign(
      next,
      named
        ? normalizeUploadInterval({
            uploadIntervalValue: uploadIntervalValue === undefined ? state.config.uploadIntervalValue : uploadIntervalValue,
            uploadIntervalUnit: uploadIntervalUnit === undefined ? state.config.uploadIntervalUnit : uploadIntervalUnit,
          })
        : legacyMs !== undefined
          ? normalizeUploadInterval({ debounceMs: legacyMs })
          : {},
    )
    const wanted = Array.isArray(next.dataPaths) ? next.dataPaths : state.config.dataPaths
    next.dataPaths = normalizeDataPaths(home, wanted).paths
    next.branch = requestedBranch

    const inherited = defaultEnvironment(state.environments)
    if (inherited !== undefined && requestedBranch !== inherited.branch) {
      const others = state.environments.filter((entry) => entry.id !== inherited.id)
      if (others.length > 0) {
        throw new Error('the branch belongs to an environment; create or select an environment instead of changing it here')
      }
      const conflict = environmentWithBranch(state.environments, requestedBranch, inherited.id)
      if (conflict !== undefined) {
        throw new Error('the branch ' + requestedBranch + ' already belongs to another environment')
      }
      const renamed = { ...inherited, id: requestedBranch, branch: requestedBranch }
      const movedBucket = state.environmentState[inherited.id]
      const environments = state.environments.map((entry) => (entry.id === inherited.id ? renamed : entry))
      const currentEnvironment = state.currentEnvironment === inherited.id ? renamed.id : state.currentEnvironment
      await writeState({
        config: next,
        environments,
        currentEnvironment,
        environmentState: { [inherited.id]: null, [renamed.id]: movedBucket ?? {} },
      })
    } else {
      if (inherited === undefined && state.environments.length > 0 && requestedBranch !== state.config.branch) {
        throw new Error('the branch belongs to an environment; create or select an environment instead of changing it here')
      }
      await writeState({ config: next })
    }
    await ensureRepo().catch(() => undefined)
    return publicConfig(next)
  }

  /**
   * Serialise public operations.
   *
   * The worktree root is derived per call, so two operations overlapping at an
   * await could otherwise read one environment and write another. The queue is
   * also what makes a switch atomic with respect to a status poll.
   */
  let operationQueue = Promise.resolve()
  /** @template T @param {() => Promise<T>} task @returns {Promise<T>} */
  function queued(task) {
    const next = operationQueue.then(task, task)
    operationQueue = next.then(() => undefined, () => undefined)
    return next
  }

  return {
    paths: { home, stateDir, repoDir, profileDir, profileName },
    readState,
    writeState,
    saveConfig: (patch) => queued(() => saveConfig(patch)),
    status: () => queued(status),
    push: (pushOptions) => queued(() => push(pushOptions)),
    pull: (pullOptions) => queued(() => pull(pullOptions)),
    rollback: (rollbackOptions) => queued(() => rollback(rollbackOptions)),
    history: (historyOptions) => queued(() => history(historyOptions)),
    versionDiff: (commit) => queued(() => versionDiff(commit)),
    restoreVersion: (commit, restoreOptions) => queued(() => restoreVersion(commit, restoreOptions)),
    createEnvironment: (createOptions) => queued(() => createEnvironment(createOptions)),
    switchEnvironment: (switchOptions) => queued(() => switchEnvironment(switchOptions)),
    renameEnvironment: (renameOptions) => queued(() => renameEnvironment(renameOptions)),
    deleteEnvironment: (deleteOptions) => queued(() => deleteEnvironment(deleteOptions)),
    deleteRemoteEnvironment: (deleteOptions) => queued(() => deleteRemoteEnvironment(deleteOptions)),
    discoverEnvironments: () => queued(discoverEnvironments),
    joinEnvironment: (joinOptions) => queued(() => joinEnvironment(joinOptions)),
    reconcile,
  }
}

/**
 * Exact dependency versions in the root importer of a pnpm lockfile.
 *
 * A profile is one package, so its lockfile has one importer (`.`) whose
 * dependency rows pair a name with the version the install resolved. A value
 * such as `1.2.3(peer@4.5.6)` or `link:../plugin` is reduced to the exact
 * version when there is one; a link has no version to compare.
 *
 * @param {string | undefined} text
 * @returns {Record<string, string>}
 */
function lockfileImporter(text) {
  /** @type {Record<string, string>} */
  const versions = {}
  if (typeof text !== 'string' || text === '') return versions
  let inImporters = false
  let inRoot = false
  let inDependencies = false
  let current
  for (const line of text.split('\n')) {
    if (/^importers:\s*$/.test(line)) {
      inImporters = true
      continue
    }
    if (!inImporters) continue
    if (/^\S/.test(line)) break
    const importer = /^ {2}(\S+):\s*$/.exec(line)
    if (importer !== null) {
      inRoot = importer[1] === '.'
      inDependencies = false
      current = undefined
      continue
    }
    if (!inRoot) continue
    if (/^ {2}\S/.test(line)) {
      inRoot = false
      continue
    }
    if (/^ {4}(dependencies|devDependencies|optionalDependencies):\s*$/.test(line)) {
      inDependencies = true
      current = undefined
      continue
    }
    if (/^ {4}\S/.test(line)) {
      inDependencies = false
      current = undefined
      continue
    }
    if (!inDependencies) continue
    const name = /^ {6}(?:'([^']+)'|"([^"]+)"|([^:]+)):\s*$/.exec(line)
    if (name !== null) {
      current = (name[1] ?? name[2] ?? name[3]).trim()
      continue
    }
    const version = /^ {8}version:\s*(.+?)\s*$/.exec(line)
    if (version !== null && current !== undefined) {
      const resolved = /^['"]?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)(?:[('"+]|$)/.exec(version[1])
      if (resolved !== null) versions[current] = resolved[1]
      current = undefined
    }
  }
  return versions
}

/**
 * Whether a dependency specifier is a semantic-version range this code can compare.
 *
 * A link, file, workspace, alias, or git spec describes a source rather than a
 * published version; the installed manifest is then the only trustworthy fact.
 *
 * @param {unknown} specifier
 * @returns {boolean}
 */
function isVersionRange(specifier) {
  if (typeof specifier !== 'string') return false
  const text = specifier.trim()
  if (text === '') return false
  if (/^(?:link|file|npm|workspace|portal|git|https?|catalog):/i.test(text)) return false
  return /^[v=]?[0-9xX*^~<>=]/.test(text)
}

/**
 * Direct dependencies a profile patch row names.
 *
 * DSH checks every composed row, not only the selected bundles, so a package a
 * patch row inserts is part of the plugin surface. A nested `name` that happens
 * to match a dependency is harmless: the package is a direct dependency, so it
 * is installed either way.
 *
 * @param {string | undefined} patch
 * @param {string[]} dependencies
 * @returns {Set<string>}
 */
function patchPluginNames(patch, dependencies) {
  const names = new Set()
  if (typeof patch !== 'string' || patch === '') return names
  const known = new Set(dependencies)
  for (const match of patch.matchAll(/(?:^|\n)\s*(?:-\s*)?name:\s*['"]?([@A-Za-z0-9._/-]+)/g)) {
    if (known.has(match[1])) names.add(match[1])
  }
  return names
}

/** One calendar day as the Settings page names it. */
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** Compatibility verdicts a history filter accepts, in the order they are shown. */
const COMPATIBILITY_STATUSES = Object.freeze(['ok', 'conflict', 'unknown'])

/**
 * The instant a `YYYY-MM-DD` day starts, in this machine's time zone.
 *
 * A day the calendar does not have (`2026-02-30`, `2026-13-01`) is refused
 * rather than rolled over into the next month: a typo must never widen a filter
 * into "everything".
 *
 * @param {unknown} value
 * @returns {Date | undefined}
 */
function dayStartOf(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  const match = DAY_PATTERN.exec(text)
  if (match === null) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const start = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) return undefined
  return start
}

/**
 * The last second of the day that starts at `start`.
 *
 * Calendar arithmetic rather than "+24h": a daylight-saving day is 23 or 25
 * hours long and still ends at its own 23:59:59.
 *
 * @param {Date} start
 * @returns {Date}
 */
function dayEndOf(start) {
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 0, 0, -1)
}

/**
 * `YYYY-MM-DDTHH:mm:ss±hh:mm` for one instant.
 *
 * Built by hand: git parses the ISO 8601 offset itself, and passing it keeps the
 * instant unambiguous whatever time zone the Host process runs in.
 *
 * @param {Date} date
 * @returns {string}
 */
function isoInstant(date) {
  const pad = (value) => String(value).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const magnitude = Math.abs(offset)
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return `${stamp}T${clock}${offset >= 0 ? '+' : '-'}${pad(Math.floor(magnitude / 60))}:${pad(magnitude % 60)}`
}

/**
 * The compatibility verdicts a filter names, or undefined for "any".
 *
 * @param {unknown} value - an array of verdicts, a single verdict, or nothing.
 * @returns {string[] | undefined | null} `null` when the value names a verdict
 *   that does not exist, so the caller can refuse instead of widening the filter.
 */
function compatibilityStatuses(value) {
  if (value === undefined || value === null) return undefined
  const named = (Array.isArray(value) ? value : [value])
    .map((entry) => String(entry ?? '').trim())
    .filter((entry) => entry !== '')
  if (named.length === 0) return undefined
  if (named.some((status) => !COMPATIBILITY_STATUSES.includes(status))) return null
  return COMPATIBILITY_STATUSES.filter((status) => named.includes(status))
}

/** Collect file names of a directory, sorted, ignoring dedicated noise. */
export async function listDir(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
  } catch {
    return []
  }
}

/** Whether a path exists (awaited stat, unlike `existsSync`). */
export async function exists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}
