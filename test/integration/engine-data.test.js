import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { cleanupRoot, makeRoot } from '../support/env.js'
import { PATCH_B } from '../support/fixtures.js'
import { makeDevice } from '../support/profile.js'
import { makeBareRemote } from '../support/remote.js'

/** Absolute path of one data path inside a device's Harness home. */
function homePath(device, rel) {
  return path.join(device.home, ...rel.split('/'))
}

async function writeData(device, rel, content) {
  const absolute = homePath(device, rel)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content, 'utf8')
  return absolute
}

async function readData(device, rel) {
  return await readFile(homePath(device, rel), 'utf8')
}

/** A fresh device that carries no configuration of its own. */
async function freshDevice(root, name) {
  return await makeDevice(root, name, { patch: PATCH_B, deps: {}, bundles: [] })
}

async function setup(t, label) {
  const root = await makeRoot(label)
  t.after(() => cleanupRoot(root, t))
  const remote = await makeBareRemote(root)
  return { root, remote }
}

test('a data file reaches a device that never configured the path', async (t) => {
  const { root, remote } = await setup(t, 'data-file')
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await writeData(deviceA, 'storages/workspace.json', '{"unit":{"version":1}}\n')
  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, true, upload.message)

  const deviceB = await freshDevice(root, 'device-b')
  // The second device keeps an empty list: the repository alone says what to restore.
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: [] })
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.match(await readData(deviceB, 'storages/workspace.json'), /unit/, 'the file arrives with its content')
})

test('a directory is uploaded whole and mirrored on restore', async (t) => {
  const { root, remote } = await setup(t, 'data-directory')
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/dsh-context'] })
  await writeData(deviceA, 'storages/dsh-context/price-book.v1.json', '{"price":1}\n')
  await writeData(deviceA, 'storages/dsh-context/recoms.v1.json', '{"recoms":[]}\n')
  assert.equal((await deviceA.engine.push()).ok, true)

  const deviceB = await freshDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/dsh-context'] })
  await writeData(deviceB, 'storages/dsh-context/local-only.json', '{"stale":true}\n')
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.match(await readData(deviceB, 'storages/dsh-context/price-book.v1.json'), /price/)
  assert.match(await readData(deviceB, 'storages/dsh-context/recoms.v1.json'), /recoms/)
  await assert.rejects(() => readData(deviceB, 'storages/dsh-context/local-only.json'), 'a file the snapshot does not carry is removed inside a mirrored directory')
})

test('a data path the snapshot does not carry stays on this device', async (t) => {
  const { root, remote } = await setup(t, 'data-keep')
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: [] })
  assert.equal((await deviceA.engine.push()).ok, true)

  const deviceB = await freshDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: ['storages/workspace.json'] })
  await writeData(deviceB, 'storages/workspace.json', '{"local":true}\n')
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.match(await readData(deviceB, 'storages/workspace.json'), /local/, 'a download never deletes data the snapshot does not describe')
})

test('an unsynced local edit to a data file blocks the download until confirmed', async (t) => {
  const { root, remote } = await setup(t, 'data-drift')
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await freshDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await writeData(deviceA, 'storages/workspace.json', '{"version":1}\n')
  assert.equal((await deviceA.engine.push()).ok, true)
  assert.equal((await deviceB.engine.pull({})).ok, true)

  await writeData(deviceB, 'storages/workspace.json', '{"version":"local-edit"}\n')
  await writeData(deviceA, 'storages/workspace.json', '{"version":2}\n')
  assert.equal((await deviceA.engine.push()).ok, true)

  const blocked = await deviceB.engine.pull({})
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blocked, 'drift')
  assert.match(await readData(deviceB, 'storages/workspace.json'), /local-edit/, 'the refusal wrote nothing')

  const applied = await deviceB.engine.pull({ confirm: true })
  assert.equal(applied.ok, true, applied.message)
  assert.match(await readData(deviceB, 'storages/workspace.json'), /"version":2/)
})

test('rollback restores the data file from before the download', async (t) => {
  const { root, remote } = await setup(t, 'data-rollback')
  const deviceA = await makeDevice(root, 'device-a')
  const deviceB = await freshDevice(root, 'device-b')
  for (const device of [deviceA, deviceB]) await device.engine.saveConfig({ repoUrl: remote, branch: 'main' })

  await writeData(deviceA, 'storages/workspace.json', '{"version":1}\n')
  assert.equal((await deviceA.engine.push()).ok, true)
  assert.equal((await deviceB.engine.pull({})).ok, true)

  await writeData(deviceA, 'storages/workspace.json', '{"version":2}\n')
  assert.equal((await deviceA.engine.push()).ok, true)
  assert.equal((await deviceB.engine.pull({})).ok, true)
  assert.match(await readData(deviceB, 'storages/workspace.json'), /"version":2/)

  const back = await deviceB.engine.rollback({})
  assert.equal(back.ok, true, back.message)
  assert.match(await readData(deviceB, 'storages/workspace.json'), /"version":1/, 'the earlier content is back')
})

test('a credential-shaped value in a data file refuses the upload', async (t) => {
  const { root, remote } = await setup(t, 'data-secrets')
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await writeData(deviceA, 'storages/workspace.json', '{"apiKey":"sk-abcdefghijklmnopqrstuvwxyz0123"}\n')

  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, false)
  assert.equal(upload.blocked, 'secrets')
  assert.ok(upload.findings.some((finding) => finding.path.includes('workspace.json')), 'the finding names the data file')
  assert.match(await readData(deviceA, 'storages/workspace.json'), /sk-/, 'the local file is untouched')
})

test('a data path that disappeared from this device is removed from the repository', async (t) => {
  const { root, remote } = await setup(t, 'data-remove')
  const deviceA = await makeDevice(root, 'device-a')
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await writeData(deviceA, 'storages/workspace.json', '{"version":1}\n')
  assert.equal((await deviceA.engine.push()).ok, true)

  await rm(homePath(deviceA, 'storages/workspace.json'), { force: true })
  assert.equal((await deviceA.engine.push()).ok, true)

  const deviceB = await freshDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main' })
  await deviceB.engine.pull({})
  await assert.rejects(() => readData(deviceB, 'storages/workspace.json'), 'the repository no longer carries the path')
})

test('the plugin market favorites file reaches a device that never configured the path', async (t) => {
  const { root, remote } = await setup(t, 'data-market-favorites')
  const deviceA = await makeDevice(root, 'device-a', { deps: { dshmarket: '1.88.3' }, bundles: ['@deepseek-ai/dsh-base', 'dshmarket'] })
  const marketPath = 'profiles/web/.dsh-market/state.json'
  const market = `${JSON.stringify({ favorites: ['https://github.com/example/plugin'] })}\n`

  const known = (await deviceA.engine.status()).knownData.find((row) => row.id === 'marketFavorites')
  assert.equal(known?.path, marketPath, 'the status offers the reference path of the running profile')
  assert.deepEqual(known?.warnings, [], 'the market state reference does not carry a generated-data warning')

  await writeData(deviceA, marketPath, market)
  await deviceA.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: [marketPath] })
  const upload = await deviceA.engine.push()
  assert.equal(upload.ok, true, upload.message)

  const deviceB = await freshDevice(root, 'device-b')
  await deviceB.engine.saveConfig({ repoUrl: remote, branch: 'main', dataPaths: [] })
  const download = await deviceB.engine.pull({})
  assert.equal(download.ok, true, download.message)
  assert.equal(await readData(deviceB, marketPath), market, 'the favorites arrive with the snapshot on a device that never added the path')
})

test('the status recommends plugin data only for plugins the profile installs', async (t) => {
  const { root } = await setup(t, 'data-recommend-installed')
  const bare = await makeDevice(root, 'device-bare', { deps: {}, bundles: ['@deepseek-ai/dsh-base'] })
  const bareIds = (await bare.engine.status()).knownData.map((row) => row.id)
  assert.deepEqual(bareIds, ['workspace', 'agents'], 'a profile without plugins is offered only the entries DSH itself writes')

  const market = await makeDevice(root, 'device-market', { deps: { dshmarket: '1.88.3' }, bundles: ['@deepseek-ai/dsh-base', 'dshmarket'] })
  const marketIds = (await market.engine.status()).knownData.map((row) => row.id)
  assert.ok(marketIds.includes('marketFavorites'), 'installing the market brings its favorites into the recommended list')
  assert.ok(!marketIds.includes('taskBoard'), 'a plugin that is not installed is still not recommended')

  const broken = await makeDevice(root, 'device-broken', { omit: ['package.json'] })
  const brokenIds = (await broken.engine.status()).knownData.map((row) => row.id)
  assert.deepEqual(brokenIds, ['workspace', 'agents'], 'a profile without package.json still gets the DSH entries')
})
