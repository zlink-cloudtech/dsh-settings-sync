/** Read registry metadata through the same pnpm configuration a profile installs with. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { parseVersion } from './semver.js'

const exec = promisify(execFile)
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const CACHE_LIMIT = 256
const CACHE_TTL_MS = 5 * 60_000
const MISS_TTL_MS = 10_000
const LOOKUP_TIMEOUT_MS = 4_000
const MAX_CONCURRENT_LOOKUPS = 8
const MAX_QUEUED_LOOKUPS = 64

export function isPackageName(name) {
  return typeof name === 'string' && name.length <= 214 && PACKAGE_NAME.test(name)
}

/** Validate a registry version without forwarding tags, ranges, paths or URL specs. */
function isExactVersion(version) {
  return typeof version === 'string' && version.length <= 256 && /^\d/.test(version) && parseVersion(version) !== undefined
}

export function createRegistryLookup(profileDir, { command = 'pnpm', args = [], env = {} } = {}) {
  const cache = new Map()
  const queued = []
  let active = 0

  function startLookups() {
    while (active < MAX_CONCURRENT_LOOKUPS && queued.length > 0) {
      const { run, resolve, expires } = queued.shift()
      if (Date.now() >= expires) {
        resolve(undefined)
        continue
      }
      active += 1
      void run().then(resolve, () => resolve(undefined)).finally(() => {
        active -= 1
        startLookups()
      })
    }
  }

  function lookup(key, spec, fields, select) {
    const now = Date.now()
    const cached = cache.get(key)
    if (cached !== undefined && cached.expires > now) return cached.result
    if (queued.length >= MAX_QUEUED_LOOKUPS) return Promise.resolve(undefined)
    const entry = { expires: now + 2 * LOOKUP_TIMEOUT_MS }
    entry.result = new Promise((resolve) => {
      queued.push({
        expires: now + LOOKUP_TIMEOUT_MS,
        async run() {
          try {
            const query = exec(command, [
              ...args, 'view', spec, ...fields, '--json',
              '--config.fetch-retries=0', '--config.manage-package-manager-versions=false',
              '--config.ignore-scripts=true', '--config.ignore-pnpmfile=true',
            ], {
              cwd: profileDir,
              env: { ...process.env, ...env },
              windowsHide: true,
              timeout: LOOKUP_TIMEOUT_MS,
              killSignal: 'SIGKILL',
              maxBuffer: 1024 * 1024,
            })
            query.child.stdin?.end()
            const { stdout } = await query
            return select(JSON.parse(stdout))
          } catch {
            return undefined
          }
        },
        resolve,
      })
      startLookups()
    }).then((value) => {
      entry.expires = Date.now() + (value === undefined ? MISS_TTL_MS : CACHE_TTL_MS)
      return value
    })
    cache.delete(key)
    cache.set(key, entry)
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
    return entry.result
  }

  return {
    async manifest(name, version) {
      if (!isPackageName(name) || !isExactVersion(version)) return undefined
      return lookup(`${name}@${version}`, `${name}@${version}`,
        ['name', 'version', 'engines', 'peerDependencies', 'os', 'cpu', 'dsh'],
        (value) => {
          const candidates = Array.isArray(value) ? value : [value]
          return candidates.find((manifest) => manifest?.name === name && manifest.version === version)
        })
    },
    async versions(name) {
      if (!isPackageName(name)) return undefined
      return lookup(name, name, ['versions'], (value) => {
        if (isExactVersion(value)) return [value]
        const versions = Array.isArray(value) ? value : value?.versions
        return Array.isArray(versions) ? versions.filter(isExactVersion) : undefined
      })
    },
  }
}
