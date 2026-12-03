/**
 * Temporary directories and path-ownership guards shared by every test layer.
 *
 * Tests may only write under a root created here and removed again by the same
 * test. The guards make that a checked property instead of a convention, so a
 * mistaken `rm` or a `DSH_HOME` pointing at the user's real profile fails loudly.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const PREFIX = 'dsh-settings-sync-'

/**
 * Create a fresh owned directory under the system temp area.
 * @param {string} label - short label that appears in the path.
 * @returns {Promise<string>}
 */
export async function makeRoot(label) {
  return await mkdtemp(path.join(os.tmpdir(), `${PREFIX}${label}-`))
}

/**
 * Refuse a root that this suite did not create: it must sit directly under the
 * system temp directory and carry the suite prefix.
 * @param {string} root
 */
export function assertTempRoot(root) {
  const resolved = path.resolve(root)
  const parent = path.dirname(resolved)
  if (parent !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith(PREFIX)) {
    throw new Error(`refusing to touch a directory this test does not own: ${resolved}`)
  }
}

/**
 * Refuse a path outside this suite's temp area.
 *
 * A lab may keep its homes in subdirectories of one owned root, so this guard
 * accepts any path below a top-level `dsh-settings-sync-*` directory.
 * @param {string} target
 */
export function assertTempPath(target) {
  const resolved = path.resolve(target)
  const tmp = path.resolve(os.tmpdir())
  if (!resolved.startsWith(`${tmp}${path.sep}`)) {
    throw new Error(`refusing to touch a path outside the temp area: ${resolved}`)
  }
  const [first] = path.relative(tmp, resolved).split(path.sep)
  if (!first.startsWith(PREFIX)) {
    throw new Error(`refusing to touch a path this suite does not own: ${resolved}`)
  }
}

/**
 * Refuse a target outside the owned root.
 * @param {string} root
 * @param {string} target
 */
export function assertOwned(root, target) {
  const owned = path.resolve(root)
  const resolved = path.resolve(target)
  if (resolved !== owned && !resolved.startsWith(`${owned}${path.sep}`)) {
    throw new Error(`refusing to touch a path outside the test root: ${resolved}`)
  }
}

/**
 * Remove an owned root unless the caller asked to keep it for inspection.
 * @param {string} root
 * @param {{ diagnostic?: (message: string) => void }} [context] - a node:test
 *   context, so a kept directory is reported in the test output.
 */
export async function cleanupRoot(root, context) {
  if (!root) return
  assertTempRoot(root)
  if (process.env.TEST_KEEP_TMP === '1') {
    context?.diagnostic?.(`kept test directory: ${root}`)
    return
  }
  // A background bootstrap may still be creating the sync worktree when the
  // test ends. Node's recursive removal can then see a directory it already
  // emptied become non-empty again; retry briefly instead of failing a test
  // that has nothing to do with cleanup.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(root, { recursive: true, force: true })
      return
    } catch (error) {
      const retryable = error?.code === 'ENOTEMPTY' || error?.code === 'EBUSY'
      if (!retryable || attempt >= 4) throw error
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)))
    }
  }
}

/** Whether a path exists, for restore assertions. */
export async function exists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}
