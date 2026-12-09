import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ENVIRONMENT_NAME_MAX,
  branchForEnvironmentName,
  defaultEnvironment,
  environmentById,
  environmentManifest,
  environmentWithBranch,
  environmentWithName,
  isUsableBranchName,
  normalizeEnvironment,
  normalizeEnvironmentBucket,
  normalizeEnvironmentName,
  normalizeEnvironments,
  resolveEnvironmentBranch,
  slugForEnvironment,
  worktreeSegments,
} from '../../lib/environments.js'

test('a display name may be Chinese, may contain spaces, and is trimmed', () => {
  assert.deepEqual(normalizeEnvironmentName('  公司  '), { ok: true, name: '公司' })
  assert.deepEqual(normalizeEnvironmentName('Home Lab'), { ok: true, name: 'Home Lab' })
})

test('an empty, over-long, or control-character name is refused with its reason', () => {
  assert.equal(normalizeEnvironmentName('   ').code, 'invalid-name')
  assert.equal(normalizeEnvironmentName(undefined).code, 'invalid-name')
  assert.equal(normalizeEnvironmentName('a\u0007b').code, 'invalid-name', 'a bell character would break the manifest')
  const long = normalizeEnvironmentName('x'.repeat(ENVIRONMENT_NAME_MAX + 1))
  assert.equal(long.code, 'name-too-long')
  assert.match(long.message, new RegExp(String(ENVIRONMENT_NAME_MAX)))
})

test('a Chinese name keeps its identity through a stable short branch label', () => {
  const branch = branchForEnvironmentName('公司')
  assert.match(branch, /^env\/e-[0-9a-f]{6}$/, 'no ASCII letters means a stable digest instead of a pinyin guess')
  assert.equal(branch, branchForEnvironmentName('公司'), 'the same name always maps to the same branch')
  assert.notEqual(branch, branchForEnvironmentName('家里'), 'different names map to different branches')
})

test('an ASCII name becomes a readable env branch', () => {
  assert.equal(branchForEnvironmentName('Home Lab'), 'env/home-lab')
  assert.equal(branchForEnvironmentName('Café'), 'env/cafe', 'accents are folded rather than dropped into the digest')
  assert.equal(slugForEnvironment('a/b'), 'a-b')
  assert.equal(branchForEnvironmentName('x'.repeat(80)).length <= 36, true)
})

test('a branch name is accepted only when git can check it out', () => {
  for (const branch of ['main', 'env/home-lab', 'feature/x-1', 'release/2026.12']) {
    assert.equal(isUsableBranchName(branch), true, branch + ' is a branch name')
  }
  for (const branch of ['', ' leading', '-dash', '.dot', 'a..b', 'a//b', 'a b', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', 'end.lock', 'end.', '/start', '@{x}', '@', 'x'.repeat(121)]) {
    assert.equal(isUsableBranchName(branch), false, JSON.stringify(branch) + ' must be refused')
  }
  assert.equal(isUsableBranchName(undefined), false)
})

test('a new environment derives its branch from the name unless one is given', () => {
  assert.deepEqual(resolveEnvironmentBranch('Home Lab', undefined), { ok: true, branch: 'env/home-lab', generated: true })
  assert.deepEqual(resolveEnvironmentBranch('Home Lab', ''), { ok: true, branch: 'env/home-lab', generated: true }, 'an empty field means "derive one"')
  assert.deepEqual(resolveEnvironmentBranch('Home Lab', '   '), { ok: true, branch: 'env/home-lab', generated: true }, 'whitespace is not a branch name')
  assert.deepEqual(resolveEnvironmentBranch('Home Lab', '  work  '), { ok: true, branch: 'work', generated: false }, 'a named branch is trimmed and used verbatim')
  assert.deepEqual(resolveEnvironmentBranch('Home Lab', 'env/team'), { ok: true, branch: 'env/team', generated: false }, 'a named branch may stay in the reserved namespace')
})

test('a named branch git cannot check out is refused with the name that was typed', () => {
  const space = resolveEnvironmentBranch('Home Lab', 'work lab')
  assert.equal(space.ok, false)
  assert.equal(space.branch, 'work lab', 'the refusal names the value the reader typed so the field can be corrected')
  assert.match(space.message, /work lab/)
  for (const branch of ['-dash', 'a..b', 'end.lock', 'x'.repeat(121)]) {
    assert.equal(resolveEnvironmentBranch('Home Lab', branch).ok, false, JSON.stringify(branch) + ' is refused')
  }
})

test('a state file without environments is upgraded in memory to one default environment', () => {
  const state = normalizeEnvironments({ config: { branch: 'master' } })
  assert.equal(state.legacy, true)
  assert.deepEqual(state.environments, [{ id: 'master', branch: 'master', name: '', createdAt: null, builtin: true }])
  assert.equal(state.currentEnvironment, 'master', 'the inherited channel is selected, so nothing needs a migration step')
  assert.equal(normalizeEnvironments({}).environments[0].branch, 'main', 'an absent configuration falls back to main')
  assert.equal(normalizeEnvironments({ config: { branch: 'not a branch' } }).environments[0].branch, 'main', 'an unusable stored branch does not become a channel')
})

test('an explicitly empty environment list stays empty rather than being re-created', () => {
  const state = normalizeEnvironments({ environments: [], currentEnvironment: 'gone', config: { branch: 'main' } })
  assert.equal(state.legacy, false)
  assert.deepEqual(state.environments, [])
  assert.equal(state.currentEnvironment, null, 'deleting the last environment leaves nothing selected')
})

test('stored environments are deduplicated by id and branch, and unusable entries are dropped', () => {
  const state = normalizeEnvironments({
    environments: [
      { id: 'main', name: '', branch: 'main', builtin: true },
      { id: 'env/work', name: '公司', branch: 'env/work' },
      { id: 'env/other', name: 'duplicate branch', branch: 'ENV/WORK' },
      { id: 'env/work', name: 'duplicate id', branch: 'env/work-2' },
      { id: 'not a branch', name: 'broken', branch: 'not a branch' },
      null,
    ],
    currentEnvironment: 'env/work',
  })
  assert.deepEqual(state.environments.map((entry) => entry.id), ['main', 'env/work'])
  assert.equal(state.currentEnvironment, 'env/work')
  assert.equal(state.environments[1].name, '公司')
  assert.equal(state.environments[1].createdAt, null)
  assert.equal(normalizeEnvironments({ environments: [{ id: 'x', branch: 'x' }], currentEnvironment: 'gone' }).currentEnvironment, null)
})

test('a display name is unique ignoring case, while empty names never collide', () => {
  const environments = [
    { id: 'main', name: '', branch: 'main' },
    { id: 'env/work', name: '公司', branch: 'env/work' },
  ]
  assert.equal(environmentWithName(environments, '公司')?.id, 'env/work')
  assert.equal(environmentWithName(environments, ' 公司 ')?.id, 'env/work')
  assert.equal(environmentWithName(environments, '公司', 'env/work'), undefined, 'renaming an environment to its own name is not a conflict')
  assert.equal(environmentWithName(environments, ''), undefined, 'the inherited channel has no name to collide on')
  assert.equal(environmentWithName(environments, '默认'), undefined)
})

test('a branch belongs to at most one environment, compared case-insensitively', () => {
  const environments = [{ id: 'main', branch: 'main' }, { id: 'env/work', branch: 'env/work' }]
  assert.equal(environmentWithBranch(environments, 'env/work')?.id, 'env/work')
  assert.equal(environmentWithBranch(environments, 'ENV/WORK')?.id, 'env/work', 'a case-only difference would collide on a case-insensitive filesystem')
  assert.equal(environmentWithBranch(environments, 'env/work', 'env/work'), undefined)
  assert.equal(environmentWithBranch(environments, 'env/other'), undefined)
})

test('the inherited environment keeps the historical worktree path', () => {
  assert.deepEqual(worktreeSegments({ id: 'main', builtin: true }), ['repo'], 'an upgrade finds the existing checkout where it was')
  assert.deepEqual(worktreeSegments({ id: 'env/work', builtin: false }), ['environments', 'env', 'work'])
  assert.deepEqual(worktreeSegments({}), ['environments', ''], 'an absent environment never maps onto the shared repo directory')
})

test('the published environment facts carry the name beside the branch', () => {
  const manifest = environmentManifest({ id: 'env/work', name: '公司', branch: 'env/work', createdAt: '2026-12-08T00:00:00.000Z', builtin: false })
  assert.deepEqual(manifest, { id: 'env/work', name: '公司', branch: 'env/work', createdAt: '2026-12-08T00:00:00.000Z', builtin: false })
})

test('a stored environment bucket is normalised field by field', () => {
  assert.deepEqual(normalizeEnvironmentBucket(undefined), { lastApplied: {}, rollbackPoints: [], pendingUploadAt: null })
  assert.deepEqual(
    normalizeEnvironmentBucket({ lastApplied: { a: 'x' }, rollbackPoints: [{ id: 1 }], pendingUploadAt: 'now', dataPaths: ['a', 7] }),
    { lastApplied: { a: 'x' }, rollbackPoints: [{ id: 1 }], pendingUploadAt: 'now', dataPaths: ['a'] },
  )
  assert.deepEqual(normalizeEnvironmentBucket({ lastApplied: [], pendingUploadAt: 3 }).lastApplied, {}, 'a junk value cannot crash the reader')
  assert.equal(normalizeEnvironmentBucket({ pendingUploadAt: 3 }).pendingUploadAt, null)
})

test('helpers agree on the identifier and the inherited environment', () => {
  const environments = [{ id: 'main', branch: 'main', builtin: true }, { id: 'env/work', branch: 'env/work', builtin: false }]
  assert.equal(environmentById(environments, 'env/work')?.branch, 'env/work')
  assert.equal(environmentById(environments, 'gone'), undefined)
  assert.equal(defaultEnvironment(environments)?.id, 'main')
  assert.equal(defaultEnvironment([{ id: 'env/work', branch: 'env/work', builtin: false }]), undefined)
  assert.equal(normalizeEnvironment({ id: 'env/work', name: 'x'.repeat(60), branch: 'env/work' }).name.length, ENVIRONMENT_NAME_MAX)
})
