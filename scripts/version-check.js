/**
 * Release guard: a pushed tag may only publish the version that `package.json`
 * declares. The release workflow passes the tag it was triggered by, so a
 * forgotten version bump or a tag cut from the wrong commit stops before the
 * GitHub release and before npm.
 *
 * `pnpm version:check <version>` accepts the tag with or without its `v`
 * prefix and compares it character by character with the manifest version.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

const USAGE = 'usage: pnpm version:check <version>'

/**
 * Reduce a tag to the version it names.
 *
 * @param {string} tag - the tag to check, for example `v0.3.0`.
 * @returns {string} the version without the optional `v` prefix.
 * @throws {Error} when no version was given or it is not a semantic version.
 */
export function normalizeTag(tag) {
  const raw = String(tag ?? '').trim()
  if (!raw) throw new Error(`no version was given; ${USAGE}`)

  const version = raw.replace(/^v/i, '')
  if (!SEMVER.test(version)) {
    throw new Error(`"${raw}" is not a version like v1.2.3`)
  }
  return version
}

/**
 * Assert that a tag names the version the manifest declares.
 *
 * @param {string} tag - the tag that triggered the release.
 * @param {string} manifestVersion - the `version` field of `package.json`.
 * @returns {string} the normalised version the tag names.
 * @throws {Error} when the tag and the manifest disagree.
 */
export function checkVersion(tag, manifestVersion) {
  const version = normalizeTag(tag)
  if (version !== manifestVersion) {
    throw new Error(
      `the tag says ${version} but package.json says ${manifestVersion}; ` +
        'bump the manifest or move the tag so both name the same version',
    )
  }
  return version
}

/** Read `version` from the manifest that sits next to this script's package. */
async function readManifestVersion() {
  const manifestPath = new URL('../package.json', import.meta.url)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (typeof manifest.version !== 'string' || !SEMVER.test(manifest.version)) {
    throw new Error(`package.json carries no usable version: ${JSON.stringify(manifest.version)}`)
  }
  return manifest.version
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entry === fileURLToPath(import.meta.url)) {
  try {
    const version = checkVersion(process.argv[2], await readManifestVersion())
    console.log(`version:check: tag and package.json agree on ${version}`)
  } catch (error) {
    console.error(`version:check: ${error.message}`)
    process.exitCode = 1
  }
}
