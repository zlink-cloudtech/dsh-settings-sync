import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mergeByKind, mergePackageJson, parseBlocks } from '../../lib/merge.js'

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

test('parseBlocks returns an empty preamble and no rows for an empty file', () => {
  assert.deepEqual(parseBlocks(''), { preamble: '', rows: [] })
  assert.deepEqual(parseBlocks('\n\n'), { preamble: '', rows: [] })
})

test('parseBlocks gives an anonymous row a stable content key', () => {
  const first = parseBlocks('- name: plugin\n  config:\n    on: true\n')
  const second = parseBlocks('- name: plugin\n  config:\n    on: true\n')
  assert.equal(first.rows.length, 1)
  assert.match(first.rows[0].key, /^anon:[0-9a-f]{8}$/)
  assert.equal(first.rows[0].key, second.rows[0].key, 'identical rows key alike across devices')
})

test('parseBlocks keeps a comment above a row with that row', () => {
  const { rows } = parseBlocks('# header\n- id: first\n  config:\n    on: true\n# about second\n- id: second\n  config:\n    on: false\n')
  assert.equal(rows.length, 2)
  assert.match(rows[1].text, /^# about second\n- id: second/)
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

test('patch merge without a common ancestor reports the same-id conflict', () => {
  const ours = '- id: row\n  config:\n    value: local\n'
  const theirs = '- id: row\n  config:\n    value: remote\n'
  const result = mergeByKind('profiles/web/cordis.patch.yml', undefined, ours, theirs)
  assert.equal(result.conflicts.length, 1)
  assert.match(result.content, /value: local/)
})

test('patch merge keeps both rows of a duplicated id', () => {
  const duplicated = '- id: same\n  config:\n    first: true\n- id: same\n  config:\n    second: true\n'
  const ours = duplicated.replace('first: true', 'first: local')
  const theirs = `${duplicated}- id: added\n  config:\n    third: true\n`
  const result = mergeByKind('profiles/web/cordis.patch.yml', duplicated, ours, theirs)
  assert.match(result.content, /first: local/, 'the first duplicate follows its local edit')
  assert.match(result.content, /second: true/, 'the second duplicate survives')
  assert.match(result.content, /third: true/, 'a new row still lands')
})

test('patch merge ends the file with exactly one newline', () => {
  const result = mergeByKind('profiles/web/cordis.patch.yml', PATCH_BASE, PATCH_BASE, PATCH_BASE)
  assert.ok(result.content.endsWith('2026-09-28.1\n'))
  assert.ok(!result.content.endsWith('\n\n'))
})

test('mergeByKind short-circuits identical sides and one-sided edits', () => {
  const identical = mergeByKind('profiles/web/package.json', '{"a":1}', '{"a":1}', '{"a":1}')
  assert.equal(identical.content, '{"a":1}')
  assert.deepEqual(identical.conflicts, [])
  assert.deepEqual(identical.notes, [])

  const localUntouched = mergeByKind('profiles/web/package.json', 'base', 'base', 'remote')
  assert.equal(localUntouched.content, 'remote')

  const remoteUntouched = mergeByKind('profiles/web/package.json', 'base', 'local', 'base')
  assert.equal(remoteUntouched.content, 'local')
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

test('package.json merge takes a remote dependency when the local side kept the base', () => {
  const base = JSON.stringify({ dependencies: { a: '1.0.0' } })
  const ours = JSON.stringify({ dependencies: { a: '1.0.0' } })
  const theirs = JSON.stringify({ dependencies: { a: '1.1.0' } })
  const result = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.equal(result.conflicts.length, 0)
  assert.equal(JSON.parse(result.content).dependencies.a, '1.1.0')
  assert.match(result.notes.join('\n'), /took dependencies\.a@1\.1\.0/)
})

test('package.json merge flags a version that both sides moved', () => {
  const base = JSON.stringify({ dependencies: { a: '1.0.0' } })
  const ours = JSON.stringify({ dependencies: { a: '1.1.0' } })
  const theirs = JSON.stringify({ dependencies: { a: '1.2.0' } })
  const result = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.equal(result.conflicts.length, 1)
  assert.equal(JSON.parse(result.content).dependencies.a, '1.1.0')
})

test('package.json merge unions devDependencies as well', () => {
  const base = JSON.stringify({ devDependencies: { ts: '1.0.0' } })
  const ours = JSON.stringify({ devDependencies: { ts: '1.0.0', 'local-tool': '2.0.0' } })
  const theirs = JSON.stringify({ devDependencies: { ts: '1.0.0', 'remote-tool': '3.0.0' } })
  const result = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.deepEqual(JSON.parse(result.content).devDependencies, {
    ts: '1.0.0',
    'local-tool': '2.0.0',
    'remote-tool': '3.0.0',
  })
})

test('package.json merge keeps a remote-only plain field but flags a field both sides moved', () => {
  const base = JSON.stringify({ name: 'profile', private: true })
  const ours = JSON.stringify({ name: 'local-profile', private: true })
  const theirs = JSON.stringify({ name: 'remote-profile', private: true })
  const conflicted = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.equal(conflicted.conflicts.length, 1)
  assert.match(conflicted.conflicts[0], /"name"/)
  assert.equal(JSON.parse(conflicted.content).name, 'local-profile')

  const remoteOnly = mergePackageJson(
    'profiles/web/package.json',
    base,
    base,
    JSON.stringify({ name: 'renamed', private: true }),
  )
  assert.deepEqual(remoteOnly.conflicts, [])
  assert.equal(JSON.parse(remoteOnly.content).name, 'renamed')
})

test('package.json merge adds a bundle the remote carries and never duplicates one', () => {
  const base = JSON.stringify({ dsh: { profile: { bundles: ['base'] } } })
  const ours = JSON.stringify({ dsh: { profile: { bundles: ['base', 'local'] } } })
  const theirs = JSON.stringify({ dsh: { profile: { bundles: ['base', 'local', 'remote', 'remote'] } } })
  const result = mergePackageJson('profiles/web/package.json', base, ours, theirs)
  assert.deepEqual(JSON.parse(result.content).dsh.profile.bundles, ['base', 'local', 'remote'])
  assert.match(result.notes.join('\n'), /added bundle remote/)
})

test('package.json merge keeps the local copy when a side is not valid JSON', () => {
  const result = mergePackageJson('profiles/web/package.json', '{}', '{"a":', '{"a":1}')
  assert.equal(result.content, '{"a":')
  assert.equal(result.conflicts.length, 1)
  assert.match(result.conflicts[0], /package\.json/)
})

test('lockfile is taken from the repository and left to pnpm', () => {
  const result = mergeByKind('profiles/web/pnpm-lock.yaml', 'a', 'b', 'c')
  assert.equal(result.content, 'c')
  assert.equal(result.notes.length, 1)

  const legacy = mergeByKind('profiles/web/pnpm-lock.yml', 'a', 'b', 'c')
  assert.equal(legacy.content, 'c', 'the older extension is treated as the same generated file')
})

test('an unknown file kind reports a conflict instead of guessing', () => {
  const result = mergeByKind('profiles/web/notes.txt', 'a', 'b', 'c')
  assert.equal(result.content, 'b')
  assert.equal(result.conflicts.length, 1)
})
