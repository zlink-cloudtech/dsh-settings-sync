/** Content fixtures shared by the profile, engine, and host tests. */

/** The patch layer a device starts from in most tests. */
export const PATCH_A = `# profile patch
- id: agent-default-model
  config:
    provider: magpie
    model: "midea/volcengine-deepseek-v4.1-flash"
- id: ui-settings-general
  config:
    welcomeNoticeVersion: 2026-09-28.1
`

/** A freshly bootstrapped profile: a patch layer with no rows. */
export const PATCH_B = '[]\n'

/** A minimal patch layer used by the host route tests. */
export const PATCH_HOST = `# profile patch
- id: agent-default-model
  config:
    provider: magpie
`

export const LOCKFILE = 'lockfileVersion: 9\n'
export const WORKSPACE = 'packages:\n  - .\n'

/**
 * Build a profile `package.json` the way DSH writes it.
 * @param {Record<string, string>} [deps]
 * @param {string[]} [bundles]
 * @returns {string}
 */
export function packageJson(deps = { 'dsh-context': '0.87.2' }, bundles = ['@deepseek-ai/dsh-base']) {
  return `${JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: deps, dsh: { profile: { bundles } } }, null, 2)}\n`
}

/**
 * Build an installed plugin manifest with only the fields compatibility reads.
 *
 * @param {string} name
 * @param {string} version
 * @param {{ enginesDsh?: string, peerDsh?: Record<string, string>, os?: string[], cpu?: string[] }} [requirements]
 * @returns {Record<string, unknown>}
 */
export function pluginManifest(name, version, requirements = {}) {
  return {
    name,
    version,
    ...(requirements.enginesDsh === undefined ? {} : { engines: { dsh: requirements.enginesDsh } }),
    ...(requirements.peerDsh === undefined ? {} : { peerDependencies: requirements.peerDsh }),
    ...(requirements.os === undefined ? {} : { os: requirements.os }),
    ...(requirements.cpu === undefined ? {} : { cpu: requirements.cpu }),
  }
}
