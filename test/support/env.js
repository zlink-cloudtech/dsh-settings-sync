/**
 * Process-level isolation for the integration layer.
 *
 * Every integration test runs in its own node:test child process, so setting
 * the environment here cannot leak into another file. The isolation matters:
 * a developer's `~/.gitconfig` may enable commit signing or hooks, and the
 * engine commits the snapshot on their behalf. The tests must see plain git.
 *
 * Import this module first in every integration file; it re-exports the path
 * helpers so a test needs one import for both.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const configDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-settings-sync-git-'))
const gitConfig = path.join(configDir, 'gitconfig')
writeFileSync(gitConfig, '[init]\n\tdefaultBranch = main\n', 'utf8')

// A profile-launched Host exports these; a test must never inherit the user's
// real profile through them. The integration tests always pass profile facts
// explicitly or set a temporary DSH_HOME/DSH_PROFILE_DIR themselves.
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR
delete process.env.DSH_PROFILE
// A DSH agent shell also exports the launcher's install facts; a test resolves
// them itself so an install never spawns the developer's real CLI.
delete process.env.DSH_INSTALL_DIR
delete process.env.DSH_NODE_EXECUTABLE

process.env.GIT_CONFIG_GLOBAL = gitConfig
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_AUTHOR_NAME = 'dsh-settings-sync test'
process.env.GIT_AUTHOR_EMAIL = 'test@example.invalid'
process.env.GIT_COMMITTER_NAME = 'dsh-settings-sync test'
process.env.GIT_COMMITTER_EMAIL = 'test@example.invalid'

process.once('exit', () => {
  try {
    rmSync(configDir, { recursive: true, force: true })
  } catch {
    // Best effort: the process is already leaving.
  }
})

export { assertOwned, assertTempRoot, cleanupRoot, exists, makeRoot } from './paths.js'
