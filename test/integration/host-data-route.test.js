import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { call, startPlugin } from '../support/host.js'
import { makeProfile } from '../support/profile.js'

async function setup(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const profile = await makeProfile(root, 'device')
  const harness = await startPlugin(profile)
  return { root, profile, harness }
}

test('the browse route lists the home with crumbs and typed entries', async (t) => {
  const { profile, harness } = await setup(t, 'browse-root')
  await mkdir(path.join(profile.home, 'storages'), { recursive: true })
  await writeFile(path.join(profile.home, 'storages', 'workspace.json'), '{"a":1}\n', 'utf8')
  await writeFile(path.join(profile.home, 'dsh-ssh.json'), '{"version":1}\n', 'utf8')

  const response = await call(harness, 'browse', { path: 'storages' })
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)
  const listing = response.body.data.listing
  assert.deepEqual(listing.crumbs, [{ path: '' }, { path: 'storages' }])
  assert.equal(listing.entries[0].name, 'workspace.json')
  assert.equal(listing.entries[0].kind, 'file')
  assert.ok(listing.entries[0].size > 0)
})

test('the browse route refuses a path that climbs out of the home', async (t) => {
  const { harness } = await setup(t, 'browse-escape')
  const response = await call(harness, 'browse', { path: '..' })
  assert.equal(response.status, 400)
  assert.equal(response.body.ok, false)
})

test('the describe route reports size and the warnings a path deserves', async (t) => {
  const { profile, harness } = await setup(t, 'describe')
  await writeFile(path.join(profile.home, '.credentials.yaml'), 'refs: {}\n', 'utf8')

  const credential = await call(harness, 'describeDataPath', { path: '.credentials.yaml' })
  assert.equal(credential.status, 200)
  assert.equal(credential.body.data.path, '.credentials.yaml')
  assert.deepEqual(credential.body.data.warnings, ['credentials'])
  assert.equal(credential.body.data.kind, 'file')

  const plain = await call(harness, 'describeDataPath', { path: 'storages/workspace.json' })
  assert.deepEqual(plain.body.data.warnings, [])
  assert.equal(plain.body.data.exists, false, 'a missing path is reported instead of failing')
})

test('the page saves the data path list through the route', async (t) => {
  const { harness } = await setup(t, 'save-paths')
  const saved = await call(harness, 'saveConfig', {
    repoUrl: '',
    branch: 'main',
    dataPaths: ['storages/workspace.json', 'task-board/ledger-v2.json'],
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body.data.config.dataPaths, ['storages/workspace.json', 'task-board/ledger-v2.json'])

  const filtered = await call(harness, 'saveConfig', { dataPaths: ['storages/workspace.json', '../escape.json'] })
  assert.deepEqual(filtered.body.data.config.dataPaths, ['storages/workspace.json'], 'an escaping path is dropped')
})
