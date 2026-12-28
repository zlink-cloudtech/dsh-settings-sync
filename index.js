/**
 * Host half of the settings-sync bundle.
 *
 * Owns three things: the engine instance bound to this profile, one HTTP route
 * the Settings page talks to, and the automatic triggers (startup fetch,
 * upload once the configured interval has passed after a local edit). It never
 * touches the profile's files on
 * its own: writing them is only ever the result of an explicit download.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, watch } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { autoUploadIntervalMs, createEngine, SYNCED_FILES } from './lib/engine.js'
import { normalizeBackend, remoteConfigured } from './lib/backends/index.js'
import { dataAbsPath, describePath, listDirectory, normalizeDataPath, warningsFor } from './lib/data.js'
import { browseLocal } from './lib/archive-store.js'
import { git } from './lib/git.js'
import { scanSecrets } from './lib/secrets.js'
import { createRegistryLookup } from './lib/registry.js'

export const name = 'settings-sync'

/** Route the Settings page uses; registered on the Web host only. */
const API_PATH = '/settings-sync/api'

/** Largest request body accepted by the route. */
const MAX_BODY_BYTES = 64 * 1024

/** This bundle's own `package.json`, resolved once relative to this module. */
const OWN_MANIFEST_PATH = new URL('./package.json', import.meta.url)

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} [rowConfig] - optional seeding values from the patch row.
 */
export function apply(ctx, rowConfig = {}) {
  const profile = resolveProfile(ctx)
  if (!profile) {
    ctx.logger?.warn?.('settings-sync: no profile is running; the plugin stays idle')
    return
  }

  const engine = createEngine({
    home: profile.home,
    profileName: profile.name,
    profileDir: profile.dir,
    deviceId: deviceLabel(profile.home),
    dshVersion: resolveDshVersion(ctx),
    platform: process.platform,
    arch: process.arch,
    // Read-only package metadata for older snapshots and repair choices,
    // asked from the registry this profile is configured with.
    registry: createRegistryLookup(profile.dir, registryInvocation(ctx)),
    readBundleComponents: (manifest, packageDir) => readBundleComponents(ctx, manifest, packageDir),
    grantExemption: (packageVersion, runtimeVersion) => grantExemption(ctx, profile.dir, packageVersion, runtimeVersion),
    runtimeSwitch: (version) => runtimeSwitchGuide(ctx, version),
    log: (line) => ctx.logger?.debug?.(`settings-sync: ${line}`),
  })

  /** Serialises engine calls so a watcher tick never interleaves with a manual action. */
  let queue = Promise.resolve()
  let running = null
  let disposed = false

  /** @template T @param {() => Promise<T>} task @returns {Promise<T>} */
  const serial = (task) => {
    const next = queue.then(task, task)
    queue = next.catch(() => undefined)
    return next
  }

  /** @param {string} action @param {string} detail */
  const report = (action, detail) => {
    if (detail) ctx.logger?.info?.(`settings-sync: ${action}: ${detail}`)
    else ctx.logger?.info?.(`settings-sync: ${action}`)
  }

  /** Run the profile's package install so a downloaded dependency list takes effect. */
  const installProfile = async () => {
    const invocation = installInvocation(ctx, profile)
    return await new Promise((resolve) => {
      let log = ''
      const child = spawn(invocation.command, invocation.args, {
        cwd: profile.dir,
        env: { ...process.env, ...invocation.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const collect = (chunk) => {
        log += chunk
        if (log.length > 20_000) log = log.slice(-20_000)
      }
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', collect)
      child.stderr?.on('data', collect)
      // Naming the source keeps "it failed" actionable: `pnpm on PATH` with
      // ENOENT is a different repair than a package manager that exited 1.
      child.on('error', (error) => resolve({ ok: false, log: `${invocation.via}: ${error.message}\n${log}`.trim() }))
      child.on('close', (code) => resolve({ ok: code === 0, log: log.trim().slice(-4000) }))
    })
  }

  /**
   * @param {'status' | 'saveConfig' | 'push' | 'pull' | 'rollback' | 'history' | 'versionDiff' | 'restoreVersion' | 'exportArchive' | 'loadArchive' | 'archiveHistory' | 'archiveDiff' | 'restoreArchive' | 'archiveRollback' | 'browseFs' | 'createEnvironment' | 'switchEnvironment' | 'joinEnvironment' | 'renameEnvironment' | 'deleteEnvironment' | 'deleteRemoteEnvironment' | 'discoverEnvironments' | 'browse' | 'describeDataPath' | 'diagnostics' | 'scanReport'} action
   * @param {Record<string, any>} params
   */
  async function dispatch(action, params) {
    switch (action) {
      case 'status': {
        const status = await engine.status()
        return { ...status, busy: running !== null }
      }
      case 'diagnostics': {
        return { ok: true, ...(await collectDiagnostics(ctx, profile, engine)) }
      }
      case 'scanReport': {
        const findings = scanSecrets('report', String(params.text ?? ''))
        return { ok: true, findings }
      }
      case 'saveConfig': {
        // Only keys the page actually sent are applied: a partial save must not
        // reset the backend, and an absent password keeps the stored one.
        const backend = params.backend === undefined ? {} : { backend: params.backend }
        const webdav = params.webdavUrl === undefined && params.webdavUsername === undefined && params.webdavPassword === undefined
          ? {}
          : {
              ...(params.webdavUrl === undefined ? {} : { webdavUrl: params.webdavUrl }),
              ...(params.webdavUsername === undefined ? {} : { webdavUsername: params.webdavUsername }),
              ...(params.webdavPassword === undefined ? {} : { webdavPassword: params.webdavPassword }),
            }
        const config = await engine.saveConfig({
          ...backend,
          ...webdav,
          ...(params.repoUrl === undefined ? {} : { repoUrl: params.repoUrl }),
          branch: params.branch,
          autoPush: Boolean(params.autoPush),
          autoPull: Boolean(params.autoPull),
          uploadIntervalValue: params.uploadIntervalValue,
          uploadIntervalUnit: params.uploadIntervalUnit,
          // The pre-interval key stays accepted so an existing patch row or an
          // older settings page still seeds a working schedule.
          debounceMs: params.debounceMs,
          ...(Array.isArray(params.dataPaths) ? { dataPaths: params.dataPaths } : {}),
          ...(params.archiveDir === undefined ? {} : { archiveDir: params.archiveDir }),
        })
        await refreshEnvironment(config)
        return { ok: true, config }
      }
      case 'createEnvironment': {
        const result = await serial(() => engine.createEnvironment({
          name: params.name,
          // Absent or empty means "derive one from the name"; the engine owns
          // both paths so the page never has to guess a branch name.
          branch: typeof params.branch === 'string' ? params.branch : undefined,
        }))
        if (result.ok === true) await refreshEnvironment()
        return result
      }
      case 'switchEnvironment': {
        const result = await serial(() => engine.switchEnvironment({
          id: params.id,
          onUnsynced: params.onUnsynced === 'upload' ? 'upload' : params.onUnsynced === 'discard' ? 'discard' : undefined,
        }))
        if (result.ok === true) await refreshEnvironment()
        return result
      }
      case 'joinEnvironment': {
        const result = await serial(() => engine.joinEnvironment({
          branch: params.branch,
          onUnsynced: params.onUnsynced === 'upload' ? 'upload' : params.onUnsynced === 'discard' ? 'discard' : undefined,
        }))
        if (result.ok === true) await refreshEnvironment()
        return result
      }
      case 'renameEnvironment': {
        const result = await serial(() => engine.renameEnvironment({ id: params.id, name: params.name }))
        if (result.ok === true) await refreshEnvironment()
        return result
      }
      case 'deleteEnvironment': {
        const result = await serial(() => engine.deleteEnvironment({
          id: params.id,
          confirm: params.confirm === true,
          deleteRemote: params.deleteRemote === true,
        }))
        if (result.ok === true) await refreshEnvironment()
        return result
      }
      case 'discoverEnvironments':
        return await serial(() => engine.discoverEnvironments())
      case 'deleteRemoteEnvironment': {
        // A remote-only channel leaves nothing behind here, so the page keeps
        // its own list in step instead of reloading the profile.
        return await serial(() => engine.deleteRemoteEnvironment({
          branch: params.branch,
          confirm: params.confirm === true,
        }))
      }
      case 'browse': {
        const listing = await listDirectory(profile.home, String(params.path ?? ''))
        return { ok: true, listing }
      }
      case 'describeDataPath': {
        const result = normalizeDataPath(profile.home, String(params.path ?? ''))
        if (!result.ok) throw new Error(result.message)
        const absolute = dataAbsPath(profile.home, result.path)
        const summary = await describePath(absolute)
        return { ok: true, path: result.path, warnings: warningsFor(result.path), ...summary }
      }
      case 'push': {
        const result = await serial(() => engine.push({ tryPush: true }))
        // A manual upload settles whatever the interval was waiting for; a
        // refusal the user has to resolve also stops the retry loop.
        if (result && (result.ok !== false || result.blocked)) await clearPending()
        return result
      }
      case 'pull':
        return await serial(() =>
          engine.pull({
            dryRun: params.dryRun === true,
            // `confirm` is the settings page's explicit "replace my configuration";
            // `force` is the older name and stays accepted.
            confirm: params.confirm === true || params.force === true,
            force: params.force === true,
            // A separate consent: an explicit restore may still name plugins
            // this DSH rejects, so the page has to ask before overriding that.
            acceptCompatibility: params.acceptCompatibility === true,
            // The repair the person picked in the dialog; the engine re-checks it
            // against the options it offers now before writing anything.
            ...(params.repair !== null && typeof params.repair === 'object' ? { repair: params.repair } : {}),
            // The preview's line diff is opt-in: only the page's "view diff"
            // asks for it, so a startup check stays a couple of file reads.
            withPatch: params.withPatch === true,
            installRunner: installProfile,
          }),
        )
      case 'rollback':
        return await serial(() => engine.rollback({ confirm: params.confirm === true, installRunner: installProfile }))
      // The offline archive folder: a separate version store that never reads
      // or writes the sync worktree, its anchors or the remote rollback points.
      case 'exportArchive':
        return await serial(() => engine.exportArchive())
      case 'loadArchive':
        return await serial(() => engine.loadArchive({ path: params.path }))
      case 'archiveHistory':
        return await engine.archiveHistory({
          page: params.page,
          limit: params.limit,
          from: params.from,
          to: params.to,
          compatibility: params.compatibility,
        })
      case 'archiveDiff':
        return await engine.archiveDiff(String(params.id ?? ''))
      case 'restoreArchive':
        return await serial(() =>
          engine.restoreArchive(String(params.id ?? ''), {
            dryRun: params.dryRun === true,
            confirm: params.confirm === true,
            acceptCompatibility: params.acceptCompatibility === true,
            // The repair the person picked in the dialog; the engine re-checks it
            // against the options it offers now before writing anything.
            ...(params.repair !== null && typeof params.repair === 'object' ? { repair: params.repair } : {}),
            withPatch: params.withPatch === true,
            installRunner: installProfile,
          }),
        )
      case 'archiveRollback':
        return await serial(() => engine.archiveRollback({ confirm: params.confirm === true, installRunner: installProfile }))
      case 'browseFs': {
        // Names and sizes only: the folder and file pickers never read contents.
        const listing = await browseLocal(params.path, { mode: params.mode === 'zip' ? 'zip' : 'dir' })
        return { ok: true, listing }
      }
      case 'history':
        return await engine.history({
          page: params.page,
          limit: params.limit,
          from: params.from,
          to: params.to,
          compatibility: params.compatibility,
        })
      case 'versionDiff':
        return await engine.versionDiff(String(params.commit ?? ''))
      case 'restoreVersion':
        return await serial(() =>
          engine.restoreVersion(String(params.commit ?? ''), {
            dryRun: params.dryRun === true,
            confirm: params.confirm === true || params.force === true,
            acceptCompatibility: params.acceptCompatibility === true,
            // The repair the person picked in the dialog; the engine re-checks it
            // against the options it offers now before writing anything.
            ...(params.repair !== null && typeof params.repair === 'object' ? { repair: params.repair } : {}),
            withPatch: params.withPatch === true,
            installRunner: installProfile,
          }),
        )
      default:
        throw new Error(`unknown method "${String(action)}"`)
    }
  }

  /** One `setTimeout` holds at most 2^31-1 ms, so a long interval is armed in chunks. */
  const MAX_TIMER_MS = 2 ** 31 - 1

  /** The configuration the automatic upload acts on, with the interval already converted. */
  /** @type {{ autoPush: boolean, autoPull: boolean, remoteConfigured: boolean, intervalMs: number }} */
  let lastConfig = { autoPush: false, autoPull: true, remoteConfigured: false, intervalMs: autoUploadIntervalMs() }

  /**
   * When the first change without an upload was seen, as an ISO stamp.
   *
   * It is persisted in `state.json` for two reasons: an interval counted in
   * hours or days outlives a Host process, and a deadline reached while nothing
   * was running is uploaded once at the next start instead of being lost.
   *
   * @type {string | null}
   */
  let pendingUploadAt = null
  /**
   * The environment the automatic upload would act on, or null when none is
   * selected. Kept beside the deadline because a switch resets both: the new
   * channel must never inherit an upload that came due for another one.
   *
   * @type {string | null}
   */
  let currentEnvironmentId = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let uploadTimer = null

  /** @param {Record<string, any>} config */
  const adoptConfig = (config) => {
    lastConfig = {
      autoPush: config.autoPush === true,
      autoPull: config.autoPull !== false,
      remoteConfigured: remoteConfigured(config),
      intervalMs: autoUploadIntervalMs(config),
    }
  }

  /** Milliseconds until the waiting change is due; 0 when it is due now or the stamp is unreadable. */
  const remainingMs = () => {
    if (!pendingUploadAt) return 0
    const started = Date.parse(pendingUploadAt)
    if (!Number.isFinite(started)) return 0
    return started + lastConfig.intervalMs - Date.now()
  }

  /** Persist whether an upload is waiting, on the queue a watcher tick shares with manual actions. */
  const recordPending = (stamp) => {
    pendingUploadAt = stamp
    return engine.writeState({ pendingUploadAt: stamp })
  }

  /** The same write from outside the queue, so it cannot clobber a concurrent save. */
  const settlePending = (stamp) => serial(() => recordPending(stamp))

  /** Forget a waiting upload; the next change starts a new deadline. */
  const clearPending = async () => {
    if (uploadTimer) clearTimeout(uploadTimer)
    uploadTimer = null
    if (pendingUploadAt === null) return
    await settlePending(null)
  }

  /**
   * Adopt the environment and deadline a state write just produced.
   *
   * Called after anything that can change the current channel (a switch, a
   * creation, a deletion, a join, a rename, or a saved configuration). The
   * timer is re-armed from the *new* channel, so a switch never fires an upload
   * the previous channel had waiting.
   *
   * @param {Record<string, any>} [config]
   */
  const refreshEnvironment = async (config) => {
    const state = await engine.readState()
    adoptConfig(config ?? state.config)
    pendingUploadAt = state.pendingUploadAt
    currentEnvironmentId = state.currentEnvironment ?? null
    armAutoUpload()
  }

  /** Arm exactly one timer for the pending deadline; nothing is armed when no upload can run. */
  const armAutoUpload = () => {
    if (uploadTimer) clearTimeout(uploadTimer)
    uploadTimer = null
    if (disposed || !lastConfig.autoPush || !lastConfig.remoteConfigured || pendingUploadAt === null) return
    if (currentEnvironmentId === null) return
    uploadTimer = setTimeout(runAutoUpload, Math.min(Math.max(remainingMs(), 0), MAX_TIMER_MS))
    uploadTimer.unref?.()
  }

  const runAutoUpload = () => {
    uploadTimer = null
    if (disposed) return
    const startedEnvironment = currentEnvironmentId
    // A chunked wake-up lands before the deadline; the remainder is waited out.
    if (remainingMs() > 0) {
      armAutoUpload()
      return
    }
    running = 'push'
    void serial(() => engine.push({ tryPush: true }))
      .then(async (result) => {
        report('auto upload', result.message)
        if (result.ok === false && !result.blocked) {
          // Offline or a failed merge: the change stays waiting, and the next
          // attempt is one full interval later instead of a busy retry loop.
          if (currentEnvironmentId === startedEnvironment) await settlePending(new Date().toISOString())
          return
        }
        if (result.blocked) report('auto upload refused', String(result.blocked))
        if (currentEnvironmentId === startedEnvironment) await settlePending(null)
      })
      .catch(async (error) => {
        ctx.logger?.warn?.(`settings-sync: auto upload failed: ${error.message}`)
        if (currentEnvironmentId === startedEnvironment) {
          await settlePending(new Date().toISOString()).catch(() => undefined)
        }
      })
      .finally(() => {
        running = null
        armAutoUpload()
      })
  }

  /** A synced file changed on this device: remember the upload and arm its deadline. */
  const onProfileChange = () => {
    if (disposed || !lastConfig.autoPush || !lastConfig.remoteConfigured || currentEnvironmentId === null) return
    void serial(async () => {
      // The persisted stamp wins, so a deadline recorded before a restart (or
      // by another Host on the same home) is never pushed back by a later edit.
      const state = await engine.readState()
      currentEnvironmentId = state.currentEnvironment ?? null
      if (currentEnvironmentId === null) return
      // A watch event can be delivered after the upload that already carried the
      // edit (the watcher and the upload share this queue). Comparing the
      // profile with the snapshot tells the two apart: when nothing differs,
      // nothing is waiting to be uploaded, and a stamp recorded now would only
      // schedule a redundant upload for work that is already done.
      const current = await engine.status().catch(() => undefined)
      const stillDiffers = current === undefined || (current.diff ?? []).some((row) => row.status !== 'same')
      if (!stillDiffers) {
        if (state.pendingUploadAt !== null) await engine.writeState({ pendingUploadAt: null })
        pendingUploadAt = null
        armAutoUpload()
        return
      }
      const stored = typeof state.pendingUploadAt === 'string' ? state.pendingUploadAt : null
      const stamp = stored ?? new Date().toISOString()
      if (stored === null) await engine.writeState({ pendingUploadAt: stamp })
      pendingUploadAt = stamp
      armAutoUpload()
    }).catch((error) => ctx.logger?.warn?.(`settings-sync: auto upload scheduling failed: ${error.message}`))
  }

  ctx.effect(() => {
    disposed = false
    return () => {
      disposed = true
      if (uploadTimer) clearTimeout(uploadTimer)
      uploadTimer = null
    }
  })

  // Watch the profile directory for edits to the files this plugin owns. A
  // directory watch (rather than four file watches) survives atomic replaces,
  // which is how the Host and the settings form write configuration.
  ctx.effect(() => {
    let watcher
    try {
      watcher = watch(profile.dir, { persistent: false }, (_event, filename) => {
        const name = typeof filename === 'string' ? filename : filename?.toString?.()
        if (!name || !SYNCED_FILES.includes(name)) return
        onProfileChange()
      })
    } catch (error) {
      ctx.logger?.warn?.(`settings-sync: cannot watch the profile directory: ${error.message}`)
      return () => undefined
    }
    return () => watcher?.close()
  })

  // Bootstrap: seed the configuration from the row, then learn the current
  // remote state without modifying the profile.
  void serial(async () => {
    try {
      await mkdir(path.join(profile.home, 'settings-sync'), { recursive: true })
      const seedable = rowConfig && typeof rowConfig === 'object'
        && (rowConfig.repoUrl || rowConfig.branch || rowConfig.backend || rowConfig.webdavUrl || rowConfig.webdavUsername)
      if (seedable) {
        const current = await engine.readState()
        // A patch row seeds an unconfigured profile, and may also name the
        // backend. The password is deliberately not read from the row: the row
        // lives in cordis.patch.yml, which is itself a synced file.
        const wantedBackend = rowConfig.backend === undefined ? undefined : normalizeBackend(rowConfig.backend)
        if (!remoteConfigured(current.config) || (wantedBackend !== undefined && wantedBackend !== current.config.backend)) {
          await engine.saveConfig({
            ...(wantedBackend === undefined ? {} : { backend: wantedBackend }),
            ...(rowConfig.repoUrl === undefined ? {} : { repoUrl: String(rowConfig.repoUrl ?? '') }),
            ...(rowConfig.webdavUrl === undefined ? {} : { webdavUrl: String(rowConfig.webdavUrl ?? '') }),
            ...(rowConfig.webdavUsername === undefined ? {} : { webdavUsername: String(rowConfig.webdavUsername ?? '') }),
            branch: String(rowConfig.branch ?? current.config.branch),
            autoPush: rowConfig.autoPush === true,
            autoPull: rowConfig.autoPull !== false,
            uploadIntervalValue: rowConfig.uploadIntervalValue,
            uploadIntervalUnit: rowConfig.uploadIntervalUnit,
            debounceMs: rowConfig.debounceMs,
          })
        }
        // A patch may also name the environment a profile should start in, by
        // id or display name; an unknown name is ignored rather than invented.
        const wantedEnvironment = typeof rowConfig.environment === 'string' ? rowConfig.environment.trim() : ''
        if (wantedEnvironment !== '') {
          const seeded = await engine.readState()
          const target = seeded.environments.find((entry) => (
            entry.id === wantedEnvironment
            || (entry.name !== '' && entry.name.toLowerCase() === wantedEnvironment.toLowerCase())
          ))
          if (target !== undefined && seeded.currentEnvironment !== target.id) {
            await engine.switchEnvironment({ id: target.id, onUnsynced: 'discard' })
          }
        }
      }
      const state = await engine.readState()
      adoptConfig(state.config)
      // A deadline that came due while this Host was not running is uploaded
      // once here; one still in the future is simply re-armed for the rest.
      pendingUploadAt = state.pendingUploadAt
      currentEnvironmentId = state.currentEnvironment ?? null
      armAutoUpload()
      if (!remoteConfigured(state.config) || currentEnvironmentId === null) return
      if (state.config.autoPull) {
        const pending = await engine.pull({ dryRun: true })
        if (pending.diff?.length) report('startup check', `${pending.diff.length} file(s) available to download`)
      }
    } catch (error) {
      ctx.logger?.warn?.(`settings-sync: startup check failed: ${error.message}`)
    }
  })

  ctx.inject(['webServer'], (web) => {
    web.effect(() =>
      web.webServer.register({
        kind: 'exact',
        path: API_PATH,
        // DSH 0.2.3 already defaults to required; declaring it keeps the route
        // behind host admission even if that default ever changes.
        auth: 'required',
        handler: (req, res) => {
          void handleRequest(web, req, res)
        },
      }),
    )
  })

  /**
   * @param {any} web - the child context that carries `webServer` and `logger`.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function handleRequest(web, req, res) {
    const reply = (status, payload) => {
      if (res.writableEnded) return
      const body = JSON.stringify(payload)
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      })
      res.end(body)
    }

    if (!trustedRequest(web, req)) {
      reply(403, { ok: false, error: 'forbidden' })
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' })
      res.end()
      return
    }

    let raw = ''
    try {
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > MAX_BODY_BYTES) throw new Error('request body too large')
      }
      const body = raw ? JSON.parse(raw) : {}
      const method = String(body?.method ?? '')
      if (method === 'push' || method === 'pull' || method === 'restoreVersion' || method === 'restoreArchive') running = method
      try {
        const data = await dispatch(method, body?.params ?? {})
        // HTTP 200 with `ok: false` means the operation was *refused*: the
        // envelope still carries `data`, and that is what the page renders
        // (blocked, willWrite, ownConfig and the consent buttons). Only a
        // request this handler could not run at all answers 400 without data.
        reply(200, { ok: data?.ok !== false, data })
      } finally {
        running = null
      }
    } catch (error) {
      running = null
      web.logger?.warn?.(`settings-sync: request failed: ${error instanceof Error ? error.message : String(error)}`)
      reply(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/**
 * Resolve the running profile's facts.
 * @param {any} ctx
 * @returns {{ home: string, dir: string, name: string } | undefined}
 */
function resolveProfile(ctx) {
  const profileContext = ctx.profileContext
  if (profileContext?.home && profileContext?.dir) {
    return { home: profileContext.home, dir: profileContext.dir, name: profileContext.name }
  }
  const home = process.env.DSH_HOME
  const dir = process.env.DSH_PROFILE_DIR
  if (home && dir) {
    return { home, dir, name: process.env.DSH_PROFILE || path.basename(dir) }
  }
  return undefined
}

/**
 * The DSH app-boot module of this installation, for the few helpers DSH
 * exports to judge and grant plugin compatibility. Loaded on demand so the
 * engine stays free of DSH imports, and a packaged launcher without a
 * resolvable app-boot only loses these extras.
 *
 * @param {any} ctx
 * @returns {Promise<any | undefined>}
 */
async function appBootModule(ctx) {
  const anchor = ctx?.profileContext?.installAnchor
  if (typeof anchor !== 'string' || anchor.length === 0) return undefined
  try {
    const entry = createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot')
    return await import(pathToFileURL(entry).href)
  } catch {
    return undefined
  }
}

/**
 * The plugin rows a bundle inserts, as DSH checks them after an install: the
 * packages its own patches name, resolved the way the loader resolves them.
 * Undefined means the declarations cannot be read reliably here.
 *
 * @param {any} ctx
 * @param {Record<string, any>} manifest
 * @param {string} packageDir
 * @returns {Promise<Array<Record<string, any>> | undefined>}
 */
async function readBundleComponents(ctx, manifest, packageDir) {
  const bundle = manifest?.dsh?.bundle
  if (bundle === undefined) return []
  const boot = await appBootModule(ctx)
  const anchor = ctx?.profileContext?.installAnchor
  const needed = ['bundlePatchPaths', 'loadOverlayPatches', 'composeEntries', 'resolveBundleDir', 'readProfileManifest']
  if (boot === undefined || needed.some((name) => typeof boot[name] !== 'function')) return undefined
  try {
    const patches = boot.bundlePatchPaths(packageDir, bundle).flatMap((file) => boot.loadOverlayPatches('dsh', file))
    const names = new Set()
    const visit = (rows) => {
      for (const row of rows) {
        if (row.group && Array.isArray(row.config)) visit(row.config)
        if (typeof row.name !== 'string' || row.name.startsWith('.') || row.name.startsWith('/') || row.name.includes(':')) continue
        const parts = row.name.split('/')
        names.add(parts.slice(0, row.name.startsWith('@') ? 2 : 1).join('/'))
      }
    }
    visit(boot.composeEntries([patches.filter((patch) => patch.insert !== undefined)]))
    return [...names].flatMap((name) => {
      try {
        return [boot.readProfileManifest('dsh', boot.resolveBundleDir('dsh', name, anchor, packageDir))]
      } catch {
        return []
      }
    })
  } catch {
    return undefined
  }
}

/**
 * Grant an exact-version exemption through DSH's own compatibility file. The
 * caller holds the person's explicit acceptance of the risk for this pair.
 *
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function grantExemption(ctx, profileDir, packageVersion, runtimeVersion) {
  const boot = await appBootModule(ctx)
  if (typeof boot?.setProfileVersionExemption !== 'function') {
    return { ok: false, message: 'this DSH does not expose version exemptions to plugins' }
  }
  try {
    await boot.setProfileVersionExemption(profileDir, packageVersion, runtimeVersion, true, true)
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The package manager registry reads go through: the launcher's own when it
 * exposes one (the desktop app ships its pnpm), otherwise pnpm on PATH. Only
 * the executable and its prefix arguments are kept; an `install` verb the
 * launcher appends for installs does not belong in a `view` call.
 *
 * @param {any} ctx
 * @returns {{ command?: string, args?: string[], env?: Record<string, string> }}
 */
function registryInvocation(ctx) {
  const manager = ctx?.profileContext?.packageManager
  if (!manager?.command) return {}
  const args = Array.isArray(manager.args) ? [...manager.args] : []
  if (args.at(-1) === 'install') args.pop()
  return { command: manager.command, args, env: manager.env ?? {} }
}

/**
 * How a person switches this installation to another DSH release. A plugin
 * cannot do it: the desktop app updates itself, and a web install is a global
 * package the person changes with their package manager.
 *
 * @returns {{ version: string, kind: 'desktop' | 'web', command?: string }}
 */
function runtimeSwitchGuide(ctx, version) {
  const desktop = typeof process.versions.electron === 'string' || Boolean(ctx?.profileContext?.packageManager?.command)
  return desktop
    ? { version, kind: 'desktop' }
    : { version, kind: 'web', command: 'npm install -g @deepseek-ai/dsh@' + version }
}

/**
 * The DSH version this Host is running.
 *
 * A launched profile hands the launcher's own `package.json` to plugins as
 * `installAnchor`. DSH checks plugin requirements against the version of its
 * `@deepseek-ai/dsh-app-boot` package, so the resolver reads that package when
 * the anchor can find it and only falls back to the anchor's own version for
 * the CLI package. No readable source means the version stays unknown rather
 * than being guessed.
 *
 * @param {any} ctx
 * @returns {string | undefined}
 */
function resolveDshVersion(ctx) {
  const anchor = ctx?.profileContext?.installAnchor
  if (typeof anchor !== 'string' || anchor.length === 0) return undefined
  const own = readPackageManifest(anchor)
  if (own?.name === '@deepseek-ai/dsh-app-boot') return own.version
  try {
    const appBoot = createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot/package.json')
    const manifest = readPackageManifest(appBoot)
    if (manifest?.version !== undefined) return manifest.version
  } catch {
    // A packaged launcher may not expose app-boot as a resolvable dependency.
  }
  if (own?.name === '@deepseek-ai/dsh') return own.version
  return undefined
}

/**
 * Read the name, version and `bugs` URL from one package manifest.
 *
 * @param {string} filename
 * @returns {{ name?: string, version?: string, bugs?: string } | undefined}
 */
function readPackageManifest(filename) {
  try {
    const manifest = JSON.parse(readFileSync(filename, 'utf8'))
    const bugs = typeof manifest?.bugs === 'string' ? manifest.bugs : manifest?.bugs?.url
    return {
      ...(typeof manifest?.name === 'string' ? { name: manifest.name } : {}),
      ...(typeof manifest?.version === 'string' && manifest.version.trim() !== ''
        ? { version: manifest.version.trim() }
        : {}),
      ...(typeof bugs === 'string' && bugs.trim() !== '' ? { bugs: bugs.trim() } : {}),
    }
  } catch {
    return undefined
  }
}

/**
 * The environment facts the Settings page offers to prefill into a GitHub
 * issue report, plus the issue-creation URL derived from this bundle's own
 * manifest.
 *
 * Deliberately excludes anything that identifies this device or this user:
 * no repository URL (which may carry a token), no absolute path, no
 * hostname, no `device` label. Everything here is safe to paste into a
 * public issue.
 *
 * @param {any} ctx
 * @param {{ home: string, dir: string, name: string }} profile
 * @param {ReturnType<typeof createEngine>} engine
 * @returns {Promise<{ issuesUrl?: string, fields: Record<string, string | number | boolean | undefined> }>}
 */
async function collectDiagnostics(ctx, profile, engine) {
  const own = readPackageManifest(OWN_MANIFEST_PATH)
  const issuesUrl = own?.bugs?.startsWith('https://github.com/')
    ? own.bugs.replace(/\/issues\/?$/, '/issues/new')
    : undefined

  const gitResult = await git(profile.dir, ['--version'], { allowFail: true }).catch(() => undefined)
  const gitVersion = gitResult?.code === 0 ? gitResult.stdout.trim() : undefined

  const anchor = ctx?.profileContext?.installAnchor
  const anchorManifest = typeof anchor === 'string' && anchor.length > 0 ? readPackageManifest(anchor) : undefined
  const launcher = anchorManifest?.name === '@deepseek-ai/dsh'
    ? 'cli'
    : anchorManifest?.name === '@deepseek-ai/dsh-app-boot'
      ? 'app'
      : 'unknown'

  let status
  try {
    status = await engine.status()
  } catch {
    status = undefined
  }

  return {
    issuesUrl,
    fields: {
      os: `${process.platform} ${os.release()} (${process.arch})`,
      dshVersion: resolveDshVersion(ctx) ?? 'unknown',
      pluginVersion: own?.version ?? 'unknown',
      nodeVersion: process.version,
      gitVersion: gitVersion ?? 'unknown',
      launcher,
      profileName: profile.name,
      environment: status?.environment === null || status?.environment === undefined
        ? 'none'
        : (status.environment.name || 'Default'),
      environmentBranch: status?.environment?.branch ?? 'none',
      environmentDefault: status?.environment?.default === true,
      environmentCount: Array.isArray(status?.environments) ? status.environments.length : 0,
      backend: status?.backend ?? 'git',
      remoteConfigured: status?.config === undefined ? false : remoteConfigured(status.config),
      branch: status?.branch ?? status?.config?.branch ?? 'main',
      autoPush: status?.config?.autoPush === true,
      autoPull: status?.config?.autoPull !== false,
      uploadIntervalValue: status?.config?.uploadIntervalValue,
      uploadIntervalUnit: status?.config?.uploadIntervalUnit,
      dataPathCount: Array.isArray(status?.config?.dataPaths) ? status.config.dataPaths.length : 0,
      hasSnapshot: status?.hasSnapshot === true,
      synced: status?.synced === true,
      lastRunAction: status?.lastRun?.action,
      lastRunOk: status?.lastRun?.ok,
      lastRunAt: status?.lastRun?.at,
    },
  }
}

/**
 * A stable per-device label, written into the repository manifest so an
 * upload can be attributed after the fact.
 *
 * @param {string} home
 * @returns {string}
 */
function deviceLabel(home) {
  const host = os
    .hostname()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const salt = createHash('sha256').update(`${home}:${os.userInfo().username}`).digest('hex').slice(0, 6)
  return `${host || 'device'}-${salt}`
}

/**
 * Resolve how this profile installs packages: the packaged application's own
 * manager first, then the `dsh` CLI, then a `pnpm` on PATH.
 *
 * Scripting the order matters because none of the three exists everywhere. Only
 * the desktop launcher passes `packageManager`; `DSH_INSTALL_DIR` is a variable
 * DSH hands to the *shells* it spawns, not one it sets for itself, so a Host
 * booted by `dsh web` has to derive the CLI from the launcher manifest it does
 * expose. A Host that exposes neither still owns a profile that `pnpm` can
 * install, which is the same last resort `dsh plugin` itself uses.
 *
 * The CLI child is always handed this profile's `DSH_HOME`: the launcher
 * resolves the home itself, and an inherited variable can name another home
 * entirely (a shell, a second instance), so the install would otherwise land
 * outside the profile whose download asked for it.
 *
 * @param {any} ctx
 * @param {{ home: string, dir: string, name: string }} profile
 * @returns {{ command: string, args: string[], env: Record<string, string>, via: string }}
 */
function installInvocation(ctx, profile) {
  const manager = ctx.profileContext?.packageManager
  if (manager?.command) {
    return { command: manager.command, args: manager.args, env: manager.env ?? {}, via: 'the launcher package manager' }
  }

  const installDir = installDirOf(ctx)
  if (installDir) {
    return {
      command: process.env.DSH_NODE_EXECUTABLE || process.execPath,
      args: [path.join(installDir, 'lib', 'bin.js'), 'plugin', '--profile', profile.name, 'install'],
      // The CLI resolves its own home from `$DSH_HOME`, so the profile that
      // asked for the install is named explicitly.
      env: { DSH_HOME: profile.home },
      via: 'the dsh CLI',
    }
  }

  return { command: 'pnpm', args: ['install'], env: {}, via: 'pnpm on PATH' }
}

/**
 * The `@deepseek-ai/dsh` directory anchoring this installation, derived the way
 * DSH derives `DSH_INSTALL_DIR` for the shells it spawns: the exported variable
 * when there is one, otherwise the launcher manifest's directory. A candidate
 * only counts when it carries the CLI entry point, so the desktop application's
 * manifest does not win over a real `dsh` installation.
 *
 * @param {any} ctx
 * @returns {string | undefined}
 */
function installDirOf(ctx) {
  const candidates = []
  if (process.env.DSH_INSTALL_DIR) candidates.push(process.env.DSH_INSTALL_DIR)
  const anchor = ctx?.profileContext?.installAnchor
  if (typeof anchor === 'string' && anchor.length > 0) candidates.push(path.dirname(anchor))
  return candidates.find((dir) => existsSync(path.join(dir, 'lib', 'bin.js')))
}

/**
 * Same-origin fence for the settings route.
 *
 * The Host may be bound to loopback or to a network address, and another local
 * process can always reach it. Requiring the request's Host header to equal
 * this server's own origin, plus an Origin header match on state-changing
 * calls, keeps DNS rebinding and cross-site posts out.
 *
 * @param {any} web
 * @param {import('node:http').IncomingMessage} req
 * @returns {boolean}
 */
function trustedRequest(web, req) {
  const origin = (() => {
    try {
      return new URL(web.webServer.getOrigin())
    } catch {
      return undefined
    }
  })()
  if (!origin) return false
  const host = req.headers.host
  if (!host) return false
  // Accept the bound address and its loopback spellings: a browser opened on
  // localhost must reach the same route as one opened on 127.0.0.1.
  const allowed = new Set([origin.host, `${origin.hostname}:${origin.port}`])
  for (const loopback of ['127.0.0.1', 'localhost', '[::1]']) allowed.add(`${loopback}:${origin.port}`)
  if (!allowed.has(host)) return false
  const requestOrigin = req.headers.origin
  if (requestOrigin) {
    try {
      if (new URL(requestOrigin).host !== host) return false
    } catch {
      return false
    }
  }
  return true
}