import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mergeByKind, mergePackageJson, parseBlocks } from '../lib/merge.js'
import { scanSecrets } from '../lib/secrets.js'

const PATCH_BASE = `# my patch
- id: agent-default-model
  config:
    provider: magpie
    model: "midea/volcengine-deepseek-v4.1-flash"
- id: ui-settings-general
  config:
    welcomeNoticeVersion: 2026-09-28.1
`

test('parseBlocks keys rows by id and keeps comments with their row', () => {
  const { rows, preamble } = parseBlocks(PATCH_BASE)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.key), ['id:agent-default-model', 'id:ui-settings-general'])
  assert.match(preamble, /# my patch/)
  assert.match(rows[1].text, /welcomeNoticeVersion/)
})

test('patch merge keeps each side\'s entry when different ids changed', () => {
  const ours = PATCH_BASE.replace('2026-09-28.1', '2026-10-01.1')
  const theirs = `${PATCH_BASE}- id: llm-pi-ai
  config:
    providers:
      midea:
        displayName: Midea
`
  const result = mergeByKind('profiles/web/cordis.patch.yml', PATCH_BASE, ours, theirs)
  assert.deepEqual(result.conflicts, [])
  assert.match(result.content, /2026-10-01\.1/, 'local edit survives')
  assert.match(result.content, /displayName: Midea/, 'remote addition lands')
  assert.equal((result.content.match(/^- id:/gm) ?? []).length, 3)
})

test('patch merge reports a same-id conflict and keeps the local row', () => {
  const ours = PATCH_BASE.replace('magpie', 'local-provider')
  const theirs = PATCH_BASE.replace('magpie', 'remote-provider')
  const result = mergeByKind('profiles/web/cordis.patch.yml', PATCH_BASE, ours, theirs)
  assert.equal(result.conflicts.length, 1)
  assert.match(result.conflicts[0], /agent-default-model/)
  assert.match(result.content, /local-provider/)
  assert.doesNotMatch(result.content, /<<<<<<<|>>>>>>>/)
})

test('patch merge takes the remote row when the local row is untouched', () => {
  const ours = PATCH_BASE
  const theirs = PATCH_BASE.replace('magpie', 'remote-provider')
  const result = mergeByKind('profiles/web/cordis.patch.yml', PATCH_BASE, ours, theirs)
  assert.deepEqual(result.conflicts, [])
  assert.match(result.content, /remote-provider/)
})

test('package.json merge unions dependencies and bundle lists', () => {
  const base = JSON.stringify({ dependencies: { a: '1.0.0' }, dsh: { profile: { bundles: ['base'] } } })
  const ours = JSON.stringify({ dependencies: { a: '1.0.0', local: '2.0.0' }, dsh: { profile: { bundles: ['base', 'local-bundle'] } } })
  const theirs = JSON.stringify({ dependencies: { a: '1.0.0', remote: '3.0.0' }, dsh: { profile: { bundles: ['base', 'remote-bundle'] } } })
  const result = mergeByKind('profiles/web/package.json', base, ours, theirs)
  const merged = JSON.parse(result.content)
  assert.deepEqual(merged.dependencies, { a: '1.0.0', local: '2.0.0', remote: '3.0.0' })
  assert.deepEqual(merged.dsh.profile.bundles, ['base', 'local-bundle', 'remote-bundle'])
  assert.deepEqual(result.conflicts, [])
})

test('package.json merge flags a version that both sides moved', () => {
  const base = JSON.stringify({ dependencies: { a: '1.0.0' } })
  const ours = JSON.stringify({ dependencies: { a: '1.1.0' } })
  const theirs = JSON.stringify({ dependencies: { a: '1.2.0' } })
  const result = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.equal(result.conflicts.length, 1)
  assert.equal(JSON.parse(result.content).dependencies.a, '1.1.0')
})

test('lockfile is taken from the repository and left to pnpm', () => {
  const result = mergeByKind('profiles/web/pnpm-lock.yaml', 'a', 'b', 'c')
  assert.equal(result.content, 'c')
  assert.equal(result.notes.length, 1)
})

test('an unknown file kind reports a conflict instead of guessing', () => {
  const result = mergeByKind('profiles/web/notes.txt', 'a', 'b', 'c')
  assert.equal(result.content, 'b')
  assert.equal(result.conflicts.length, 1)
})

test('secret scan flags literals but not credential references', () => {
  const patch = `- id: llm
  config:
    apiKeyEnv: MIDEA_API_KEY
    headers:
      Authorization: "Bearer abcdefghijklmnopqrstuvwxyz"
    clientSecret: "fixture-value-not-a-credential"
`
  const findings = scanSecrets('profiles/web/cordis.patch.yml', patch)
  const kinds = findings.map((finding) => finding.kind)
  assert.ok(kinds.includes('bearer-literal'))
  assert.ok(kinds.includes('inline-credential'))
  assert.equal(findings.length, 2)
  assert.equal(findings.some((finding) => finding.preview.includes('MIDEA')), false)
})

test('secret scan ignores long non-secret values', () => {
  const content = `model: midea/volcengine-deepseek-v4.1-flash
baseURL: http://127.0.0.1:3425/v1
apiKeyEnv: DEEPSEEK_API_KEY
`
  assert.deepEqual(scanSecrets('x.yml', content), [])
})
