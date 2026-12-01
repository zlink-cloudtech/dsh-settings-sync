import assert from 'node:assert/strict'
import { test } from 'node:test'

import { failureLine } from '../../lib/git.js'

test('a rejected push reports the rejected ref, not the destination', () => {
  const stderr = `To /tmp/remote.git
 ! [rejected]        main -> main (fetch first)
error: failed to push some refs to '/tmp/remote.git'
hint: Updates were rejected because the remote contains work that you do not
hint: have locally.
`
  assert.equal(failureLine(stderr), '! [rejected]        main -> main (fetch first)')
})

test('a server-side refusal outranks the local summary', () => {
  const stderr = `remote: error: GH006: Protected branch update failed
To git@example.invalid:me/config.git
error: failed to push some refs to 'git@example.invalid:me/config.git'
`
  assert.equal(failureLine(stderr), 'remote: error: GH006: Protected branch update failed')
})

test('a fatal line is reported when there is no remote error', () => {
  const stderr = `fatal: couldn't find remote ref main
`
  assert.equal(failureLine(stderr), "fatal: couldn't find remote ref main")
})

test('the last meaningful line is the fallback', () => {
  const stderr = `To /tmp/remote.git
some transport detail
`
  assert.equal(failureLine(stderr), 'some transport detail')
})

test('destination and hint lines are never reported', () => {
  const stderr = `To /tmp/remote.git
Everything up-to-date
hint: not a reason
`
  assert.equal(failureLine(stderr, 'fallback'), 'fallback')
})

test('an empty stderr returns the requested fallback', () => {
  assert.equal(failureLine(''), 'git failed')
  assert.equal(failureLine('   \n\t\n'), 'git failed')
  assert.equal(failureLine(undefined, 'push rejected'), 'push rejected')
})
