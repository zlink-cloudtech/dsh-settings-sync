/**
 * The environment model: one named sync channel, mapped to one git branch.
 *
 * Everything here is a pure function over plain objects, so the settings page,
 * the Host, and the engine all share one definition of what a valid environment
 * is. The module deliberately has no DSH imports and no filesystem access: it is
 * usable from tests and from the engine on a machine with no working profile.
 *
 * An environment is stored as `{ id, name, branch, createdAt, builtin }`:
 * - `id` is the stable identifier and is also a git branch name, so a channel
 *   can always be inspected with ordinary git commands.
 * - `branch` is recorded explicitly instead of being inferred from `id`; the
 *   upgrade path keeps a user branch (`main`, `master`, anything) as the
 *   built-in default, and a later feature may re-point an environment without
 *   renaming it.
 * - `name` is what the reader sees (Chinese is fine); it is not part of any
 *   path, which is why a Chinese name never has to become a pinyin branch.
 * - `builtin` marks the channel inherited from the pre-environment state: its
 *   local worktree stays at the historical `settings-sync/repo` path, so the
 *   upgrade needs no move and no re-upload.
 */
import { createHash } from 'node:crypto'

/** Branches created for new environments live under this namespace. */
export const ENVIRONMENT_BRANCH_PREFIX = 'env/'

/** Longest display name accepted, in code points. */
export const ENVIRONMENT_NAME_MAX = 40

/** Longest branch name accepted; git allows more, but a channel label is short. */
export const ENVIRONMENT_BRANCH_MAX = 120

/**
 * Whether a string carries a character no name or branch may contain.
 *
 * Control characters would break the page and the manifest; the git ref rules
 * add a small set of punctuation. The check is written as a loop because a
 * regular expression over control characters is exactly what the linter flags,
 * and a table is clearer about the rules anyway.
 *
 * @param {string} text
 * @param {string} [extra] - additional forbidden punctuation.
 * @returns {boolean}
 */
function hasForbiddenCharacter(text, extra = '') {
  for (const character of text) {
    const code = character.codePointAt(0)
    if (code !== undefined && (code < 0x20 || code === 0x7f)) return true
    if (extra.includes(character)) return true
  }
  return false
}

/** Directory (under the plugin state directory) holding the inherited worktree. */
export const DEFAULT_WORKTREE_DIR = 'repo'

/** Directory (under the plugin state directory) holding one worktree per new environment. */
export const ENVIRONMENTS_WORKTREE_DIR = 'environments'

/**
 * Normalise a requested display name.
 *
 * The name may be any human language, so only things that break the page or the
 * manifest are refused: control characters, an empty value, and a length no one
 * can read in a selector.
 *
 * @param {unknown} value
 * @returns {{ ok: true, name: string } | { ok: false, code: string, message: string }}
 */
export function normalizeEnvironmentName(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') {
    return { ok: false, code: 'invalid-name', message: 'an environment needs a name' }
  }
  if (hasForbiddenCharacter(text)) {
    return { ok: false, code: 'invalid-name', message: 'an environment name cannot contain control characters' }
  }
  const length = [...text].length
  if (length > ENVIRONMENT_NAME_MAX) {
    return {
      code: 'name-too-long',
      ok: false,
      message: `an environment name is at most ${ENVIRONMENT_NAME_MAX} characters`,
    }
  }
  return { ok: true, name: text }
}

/**
 * Whether a string is usable as a git branch name.
 *
 * This mirrors the ref-format rules that matter for a branch checked out on
 * disk; it is deliberately conservative because the name is both a ref and a
 * directory component. Remote branches come from `ls-remote` and are valid, so
 * the check only protects locally generated or user-provided values.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isUsableBranchName(value) {
  if (typeof value !== 'string') return false
  if (value.trim() === '' || value.trim() !== value) return false
  if ([...value].length > ENVIRONMENT_BRANCH_MAX) return false
  if (value.startsWith('-') || value.startsWith('.') || value.startsWith('/')) return false
  if (value.endsWith('.') || value.endsWith('/') || value.endsWith('.lock')) return false
  if (value === '@' || value.includes('..') || value.includes('//') || value.includes('@{')) return false
  if (hasForbiddenCharacter(value, ' ~^:?*[\\')) return false
  return value.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}

/**
 * The ASCII slug a display name contributes to a branch name.
 *
 * Accents are folded, then everything that is not a letter or digit becomes a
 * dash. A name with no usable ASCII (a pure Chinese name, for example) keeps its
 * identity through a short digest instead of being rejected or forced into a
 * hand-written transliteration: the branch is an implementation detail the page
 * always shows next to the name.
 *
 * @param {string} name
 * @returns {string}
 */
export function slugForEnvironment(name) {
  const source = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  const slug = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')
  if (slug !== '') return slug
  const digest = createHash('sha256').update(String(name ?? '')).digest('hex').slice(0, 6)
  return `e-${digest}`
}

/**
 * The branch a newly created environment owns.
 * @param {string} name
 * @returns {string}
 */
export function branchForEnvironmentName(name) {
  return `${ENVIRONMENT_BRANCH_PREFIX}${slugForEnvironment(name)}`
}

/**
 * The branch a new environment will own: the one the reader typed, or one
 * derived from the display name.
 *
 * A named branch is taken verbatim — including outside the reserved `env/`
 * namespace — because the point of naming it is to match an existing git
 * convention or a branch protection rule. Whether that branch is free is a
 * matter for the engine, which can see the local and remote refs; this only
 * answers whether the name is usable at all.
 *
 * @param {string} name - the already normalized display name.
 * @param {unknown} requested - the branch the reader typed, if any.
 * @returns {{ ok: true, branch: string, generated: boolean } | { ok: false, branch: string, generated: boolean, message: string }}
 */
export function resolveEnvironmentBranch(name, requested) {
  const text = typeof requested === 'string' ? requested.trim() : ''
  if (text === '') return { ok: true, branch: branchForEnvironmentName(name), generated: true }
  if (!isUsableBranchName(text)) {
    return {
      ok: false,
      branch: text,
      generated: false,
      message: '"' + text + '" is not a usable git branch name',
    }
  }
  return { ok: true, branch: text, generated: false }
}

/**
 * An environment whose display name matches, ignoring case and surrounding
 * whitespace. Unnamed environments (the inherited default) never match.
 *
 * @param {Array<{ id: string, name: string }>} environments
 * @param {string} name
 * @param {string} [exceptId]
 * @returns {{ id: string, name: string } | undefined}
 */
export function environmentWithName(environments, name, exceptId) {
  const wanted = String(name ?? '').trim().toLowerCase()
  if (wanted === '') return undefined
  return environments.find(
    (env) => env.id !== exceptId && String(env.name ?? '').trim().toLowerCase() === wanted,
  )
}

/**
 * The environment that already owns a branch (or the id, which is a branch).
 *
 * Compared case-insensitively: a case-only difference would still collide on a
 * case-insensitive filesystem, which is where many profiles live.
 *
 * @param {Array<{ id: string, branch: string }>} environments
 * @param {string} branch
 * @param {string} [exceptId]
 * @returns {{ id: string, branch: string } | undefined}
 */
export function environmentWithBranch(environments, branch, exceptId) {
  const wanted = String(branch ?? '').trim().toLowerCase()
  if (wanted === '') return undefined
  return environments.find(
    (env) => env.id !== exceptId && (String(env.branch).toLowerCase() === wanted || String(env.id).toLowerCase() === wanted),
  )
}

/**
 * The environment entries safe to use, in creation order.
 *
 * An entry with an unusable id or branch is dropped rather than repaired: the
 * branch is the data location, so guessing one would point a channel at someone
 * else's history. Entries are also deduplicated by id and branch so a hand-edited
 * state file cannot make two environments share one channel.
 *
 * @param {unknown} value - one stored entry.
 * @returns {{ id: string, name: string, branch: string, createdAt: string | null, builtin: boolean } | undefined}
 */
export function normalizeEnvironment(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const id = String(value.id ?? '').trim()
  if (!isUsableBranchName(id)) return undefined
  const branch = value.branch === undefined ? id : String(value.branch).trim()
  if (!isUsableBranchName(branch)) return undefined
  const name = [...String(value.name ?? '')]
    .filter((character) => {
      const code = character.codePointAt(0)
      return code !== undefined && code >= 0x20 && code !== 0x7f
    })
    .join('')
    .trim()
    .slice(0, ENVIRONMENT_NAME_MAX)
  const createdAt = typeof value.createdAt === 'string' && value.createdAt.trim() !== ''
    ? value.createdAt
    : null
  return { id, name, branch, createdAt, builtin: value.builtin === true }
}

/**
 * The environment list of a stored state file.
 *
 * A state file written before environments existed has no `environments` key.
 * That is the upgrade path, not an error: the configured branch becomes the
 * built-in default environment and is selected, so every existing action keeps
 * working without a migration step. An explicitly empty list (after deleting the
 * last environment) is different and is kept empty, which is what makes "no
 * environment selected" representable.
 *
 * @param {{ config?: { branch?: unknown }, environments?: unknown, currentEnvironment?: unknown }} [raw]
 * @returns {{ environments: Array<{ id: string, name: string, branch: string, createdAt: string | null, builtin: boolean }>, currentEnvironment: string | null, legacy: boolean }}
 */
export function normalizeEnvironments(raw = {}) {
  if (!Array.isArray(raw?.environments)) {
    const branch = typeof raw?.config?.branch === 'string' && isUsableBranchName(raw.config.branch.trim())
      ? raw.config.branch.trim()
      : 'main'
    return {
      environments: [{ id: branch, branch, name: '', createdAt: null, builtin: true }],
      currentEnvironment: branch,
      legacy: true,
    }
  }
  const environments = []
  const seen = new Set()
  for (const entry of raw.environments) {
    const normalized = normalizeEnvironment(entry)
    if (normalized === undefined) continue
    const key = normalized.id.toLowerCase()
    const branchKey = normalized.branch.toLowerCase()
    if (seen.has(key) || seen.has(branchKey)) continue
    seen.add(key)
    seen.add(branchKey)
    environments.push(normalized)
  }
  const wanted = typeof raw.currentEnvironment === 'string' ? raw.currentEnvironment : null
  const current = environments.find((env) => env.id === wanted)
  return { environments, currentEnvironment: current?.id ?? null, legacy: false }
}

/**
 * The environment with this id, if it is still registered.
 * @param {Array<{ id: string }>} environments
 * @param {string | null | undefined} id
 */
export function environmentById(environments, id) {
  if (typeof id !== 'string') return undefined
  return environments.find((env) => env.id === id)
}

/**
 * The environment inherited from the pre-environment configuration, if any.
 * @param {Array<{ builtin: boolean }>} environments
 */
export function defaultEnvironment(environments) {
  return environments.find((env) => env.builtin === true)
}

/**
 * Where one environment's local worktree lives, relative to the plugin state
 * directory.
 *
 * The inherited channel keeps the historical `repo` directory; every other
 * channel gets its own directory so switching is a directory swap instead of a
 * checkout that could trip over uncommitted content.
 *
 * @param {{ id: string, builtin?: boolean }} environment
 * @returns {string[]}
 */
export function worktreeSegments(environment) {
  if (environment?.builtin === true) return [DEFAULT_WORKTREE_DIR]
  // A branch's own path components are safe here: a valid ref may not contain
  // `..`, a leading dot component, or a separator that is not `/`. Keeping them
  // readable matters because the settings page shows this path for troubleshooting.
  return [ENVIRONMENTS_WORKTREE_DIR, ...String(environment?.id ?? '').split('/')]
}

/**
 * The environment facts a snapshot publishes, so another device can discover the
 * channel by its display name instead of by its branch name.
 *
 * @param {{ id: string, name: string, branch: string, createdAt: string | null, builtin: boolean }} environment
 * @returns {{ id: string, name: string, branch: string, createdAt: string | null, builtin: boolean }}
 */
export function environmentManifest(environment) {
  return {
    id: environment.id,
    name: environment.name,
    branch: environment.branch,
    createdAt: environment.createdAt,
    builtin: environment.builtin === true,
  }
}

/**
 * The environment fields a page may display, without leaking internal flags.
 * @param {any} environment
 * @param {string | null} currentEnvironment
 */
export function environmentView(environment, currentEnvironment) {
  return {
    id: environment.id,
    name: environment.name,
    branch: environment.branch,
    createdAt: environment.createdAt,
    default: environment.builtin === true,
    current: environment.id === currentEnvironment,
  }
}

/**
 * A bucket of per-environment state.
 *
 * @param {Record<string, any> | undefined} value
 * @returns {{ lastApplied: Record<string, string>, rollbackPoints: any[], pendingUploadAt: string | null, dataPaths?: string[] }}
 */
export function normalizeEnvironmentBucket(value) {
  const source = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    lastApplied: source.lastApplied !== null && typeof source.lastApplied === 'object' && !Array.isArray(source.lastApplied)
      ? source.lastApplied
      : {},
    rollbackPoints: Array.isArray(source.rollbackPoints) ? source.rollbackPoints : [],
    pendingUploadAt: typeof source.pendingUploadAt === 'string' ? source.pendingUploadAt : null,
    ...(Array.isArray(source.dataPaths) ? { dataPaths: source.dataPaths.filter((entry) => typeof entry === 'string') } : {}),
  }
}
