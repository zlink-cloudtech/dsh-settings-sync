import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { checkVersion, normalizeTag } from '../../scripts/version-check.js'

const repo = path.join(import.meta.dirname, '..', '..')
const script = path.join(repo, 'scripts', 'version-check.js')
const manifest = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'))

/**
 * Run the command the release workflow runs.
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
}

test('a tag names the declared version with or without its v prefix', () => {
  assert.equal(normalizeTag('v0.3.0'), '0.3.0', 'the v prefix is a tag convention, not part of the version')
  assert.equal(normalizeTag('0.3.0'), '0.3.0')
  assert.equal(checkVersion(`v${manifest.version}`, manifest.version), manifest.version)
  assert.equal(checkVersion(manifest.version, manifest.version), manifest.version)
})

test('a tag that disagrees with package.json is rejected and names both versions', () => {
  assert.throws(
    () => checkVersion('v0.3.1', '0.3.0'),
    (error) => /0\.3\.1/.test(error.message) && /0\.3\.0/.test(error.message),
    'the message says which tag was pushed and which version the manifest declares',
  )
})

test('a missing version is a usage error, not a silent pass', () => {
  assert.throws(() => normalizeTag(undefined), /usage: pnpm version:check <version>/)
  assert.throws(() => normalizeTag('   '), /usage: pnpm version:check <version>/)
})

test('a tag that is not a semantic version is rejected', () => {
  for (const tag of ['release-0.3.0', 'v0.3', '0.3.0.1', 'v0.3.0-']) {
    assert.throws(() => normalizeTag(tag), /is not a version like v1\.2\.3/, `${tag} is rejected`)
  }
})

test('a prerelease tag only matches the same prerelease manifest version', () => {
  assert.equal(checkVersion('v0.4.0-next.1', '0.4.0-next.1'), '0.4.0-next.1')
  assert.throws(() => checkVersion('v0.4.0', '0.4.0-next.1'), /0\.4\.0-next\.1/)
})

test('build metadata must match exactly', () => {
  assert.equal(checkVersion('v0.3.0+ci.1', '0.3.0+ci.1'), '0.3.0+ci.1')
  assert.throws(() => checkVersion('v0.3.0', '0.3.0+ci.1'), /0\.3\.0\+ci\.1/)
})

test('the release command exits zero for the manifest version', () => {
  const result = run([`v${manifest.version}`])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(manifest.version.replace(/[.+]/g, '\\$&')))
})

test('the release command exits non-zero when the tag names another version', () => {
  const result = run([`v${manifest.version}-tagged`])
  assert.equal(result.status, 1, 'a mismatch fails the release workflow')
  assert.match(result.stderr, /version:check:/)
  assert.match(result.stderr, new RegExp(manifest.version.replace(/[.+]/g, '\\$&')))
})
