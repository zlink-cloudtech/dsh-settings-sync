import assert from 'node:assert/strict'
import { test } from 'node:test'

import { compareVersions, parseVersion, satisfies } from '../../lib/semver.js'

test('an exact version parses and prereleases sort below the release', () => {
  const release = parseVersion('0.2.3')
  const prerelease = parseVersion('0.2.3-alpha.3')
  assert.ok(release)
  assert.ok(prerelease)
  assert.equal(compareVersions(prerelease, release), -1)
  assert.equal(compareVersions(release, prerelease), 1)
  assert.equal(compareVersions(prerelease, parseVersion('0.2.3-alpha.2')), 1)
  assert.equal(compareVersions(parseVersion('0.2.3-alpha.2'), parseVersion('0.2.3-alpha.10')), -1, 'numeric identifiers compare numerically')
  assert.equal(parseVersion('not-a-version'), undefined)
})

test('a caret range accepts the DSH prerelease the running version uses', () => {
  assert.equal(satisfies('0.2.3-alpha.3', '^0.2.2'), true)
  assert.equal(satisfies('0.2.3-alpha.3', '^0.2.2-rc.2'), true)
  assert.equal(satisfies('0.3.0-alpha.1', '^0.2.2-rc.2'), false, 'the next minor prerelease is outside the caret')
  assert.equal(satisfies('0.1.0', '^0.1.0-rc.7'), true)
})

test('tilde, comparator, union and hyphen ranges follow npm semantics', () => {
  assert.equal(satisfies('4.2.1', '~4.2.0-alpha.2'), true)
  assert.equal(satisfies('4.3.0', '~4.2.0-alpha.2'), false)
  assert.equal(satisfies('0.2.3', '>=0.2.2-rc.3 <0.3.0'), true)
  assert.equal(satisfies('0.3.0-alpha.1', '>=0.2.2-rc.3 <0.3.0'), true, 'a prerelease below the upper bound is allowed')
  assert.equal(satisfies('0.3.0', '>=0.2.2-rc.3 <0.3.0'), false)
  assert.equal(satisfies('0.2.0-rc.2', '>=0.2.0-rc.2 || >=0.2.1-rc.2'), true)
  assert.equal(satisfies('1.3.0', '1.2.3 - 2.3.4'), true)
  assert.equal(satisfies('2.3.5', '1.2.3 - 2.3.4'), false)
  assert.equal(satisfies('1.2.5', '1.2.x'), true)
  assert.equal(satisfies('1.3.0', '1.2.x'), false)
  assert.equal(satisfies('1.2.4', '>= 1.2.3'), true, 'whitespace after an operator is accepted')
  assert.equal(satisfies('2.0.0', '^ 1.2.3'), false)
})

test('the wildcard accepts anything and an empty or malformed range accepts nothing', () => {
  assert.equal(satisfies('0.0.0', '*'), true)
  assert.equal(satisfies('9.9.9', 'x'), true)
  assert.equal(satisfies('1.0.0', ''), false, 'an empty engines.dsh is a rejection')
  assert.equal(satisfies('1.0.0', 'definitely not a range'), false)
  assert.equal(satisfies('not-a-version', '^1.0.0'), false)
})
