/**
 * Simulated devices for the engine and host layers.
 *
 * A device is a real directory tree: its own DSH home, a `profiles/web`
 * directory carrying the four synced files, and an engine bound to it. The
 * engine only sees the filesystem, so this is the same structure a real Host
 * produces; no DSH process is involved.
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { createEngine } from '../../lib/engine.js'
import { LOCKFILE, PATCH_A, WORKSPACE, packageJson } from './fixtures.js'

/** The profile directory behind a device or profile fixture. */
function profileDirOf(profile) {
  return profile.profileDir ?? profile.dir
}

/**
 * Write one profile's four synced files.
 *
 * @param {string} profileDir
 * @param {{ deps?: Record<string, string>, bundles?: string[], patch?: string,
 *   lockfile?: string, workspace?: string, omit?: string[], plugins?: Array<Record<string, any>> }} [seed]
 * @returns {Promise<Record<string, string>>} the files that were written.
 */
export async function seedProfile(profileDir, seed = {}) {
  await mkdir(profileDir, { recursive: true })
  const files = {
    'package.json': packageJson(seed.deps ?? { 'dsh-context': '0.87.2' }, seed.bundles ?? ['@deepseek-ai/dsh-base']),
    'cordis.patch.yml': seed.patch ?? PATCH_A,
    'pnpm-lock.yaml': seed.lockfile ?? LOCKFILE,
    'pnpm-workspace.yaml': seed.workspace ?? WORKSPACE,
  }
  const written = {}
  for (const [file, content] of Object.entries(files)) {
    if (seed.omit?.includes(file)) continue
    await writeFile(path.join(profileDir, file), content, 'utf8')
    written[file] = content
  }
  for (const plugin of seed.plugins ?? []) {
    const name = String(plugin.name)
    const dir = path.join(profileDir, 'node_modules', ...name.split('/'))
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'package.json'), `${JSON.stringify(plugin, null, 2)}\n`, 'utf8')
  }
  return written
}

/**
 * A profile directory plus its own DSH home, without an engine.
 * @param {string} root
 * @param {string} name
 * @param {Parameters<typeof seedProfile>[1]} [seed]
 */
export async function makeProfile(root, name, seed = {}) {
  const home = path.join(root, name, 'home')
  const profileDir = path.join(home, 'profiles', 'web')
  const files = await seedProfile(profileDir, seed)
  return { home, dir: profileDir, profileDir, files }
}

/**
 * A simulated device: its own home, profile directory, and engine.
 * @param {string} root
 * @param {string} name
 * @param {Parameters<typeof seedProfile>[1]} [seed]
 * @param {{ dshVersion?: string, platform?: string, arch?: string }} [options]
 */
export async function makeDevice(root, name, seed = {}, options = {}) {
  const profile = await makeProfile(root, name, seed)
  const engine = createEngine({
    home: profile.home,
    profileName: 'web',
    profileDir: profile.profileDir,
    deviceId: name,
    dshVersion: options.dshVersion ?? '0.2.3-alpha.3',
    platform: options.platform ?? 'linux',
    arch: options.arch ?? 'x64',
  })
  return { ...profile, engine }
}

/** Absolute path of one synced file inside a device or profile fixture. */
export function profilePath(profile, file) {
  return path.join(profileDirOf(profile), file)
}

/** Read one file from a device's profile. */
export async function readProfile(profile, file) {
  return await readFile(profilePath(profile, file), 'utf8')
}

/** Write one file in a device's profile. */
export async function writeProfile(profile, file, content) {
  await writeFile(profilePath(profile, file), content, 'utf8')
}

/** Remove one file from a device's profile. */
export async function removeProfile(profile, file) {
  await unlink(profilePath(profile, file))
}

/** Read the engine's `state.json`, or undefined before it exists. */
export async function readStateFile(home) {
  try {
    return JSON.parse(await readFile(path.join(home, 'settings-sync', 'state.json'), 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Merge a patch into the engine's `state.json`.
 *
 * The automatic-upload tests use it to age a recorded deadline: an interval
 * counted in hours cannot be waited out inside a test run.
 *
 * @param {string} home
 * @param {Record<string, unknown>} patch
 */
export async function writeStateFile(home, patch) {
  const current = (await readStateFile(home)) ?? {}
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
  // The engine stores the per-channel fields in an environment bucket and keeps
  // the top-level fields as mirrors of the current channel. A test that ages a
  // deadline must patch both, or the engine reads the untouched bucket.
  const scoped = ['pendingUploadAt', 'lastApplied', 'rollbackPoints'].filter((key) => key in patch)
  const active = next.currentEnvironment
  if (scoped.length > 0 && typeof active === 'string' && next.environmentState?.[active] !== undefined) {
    const bucket = { ...next.environmentState[active] }
    for (const key of scoped) bucket[key] = patch[key]
    next.environmentState = { ...next.environmentState, [active]: bucket }
  }
  await writeFile(path.join(home, 'settings-sync', 'state.json'), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return next
}
