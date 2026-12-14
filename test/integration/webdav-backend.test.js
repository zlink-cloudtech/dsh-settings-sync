import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import '../support/env.js'
import { BackendError } from '../../lib/backends/index.js'
import { deleteTarget, describe, fetchSnapshot, listTargets, probe, publishSnapshot } from '../../lib/backends/webdav.js'
import { cleanupRoot, exists, makeRoot } from '../support/env.js'
import { startWebdav } from '../support/webdav.js'

/** The credentials every test server expects, kept fake on purpose. */
const USERNAME = 'dev'
const PASSWORD = 'dav-test-password'

/**
 * One fake server on a dynamic port with a temporary storage root.
 *
 * @param {import('node:test').TestContext} t
 * @param {{ username?: string, password?: string }} [options]
 * @returns {Promise<{ root: string, server: Awaited<ReturnType<typeof startWebdav>> }>}
 */
async function lab(t, options = {}) {
  const root = await makeRoot('webdav-backend')
  const server = await startWebdav({
    username: typeof options.username === 'string' ? options.username : USERNAME,
    password: typeof options.password === 'string' ? options.password : PASSWORD,
    root: path.join(root, 'remote'),
  })
  t.after(async () => {
    await server.close()
    await cleanupRoot(root, t)
  })
  return { root, server }
}

/**
 * @param {Awaited<ReturnType<typeof startWebdav>>} server
 * @param {{ url?: string, username?: string, password?: string, branch?: string, profile?: string }} [overrides]
 * @returns {{ url: string, username: string, password: string, branch: string, profile: string }}
 */
function connection(server, overrides = {}) {
  return {
    url: typeof overrides.url === 'string' ? overrides.url : server.url,
    username: typeof overrides.username === 'string' ? overrides.username : USERNAME,
    password: typeof overrides.password === 'string' ? overrides.password : PASSWORD,
    branch: typeof overrides.branch === 'string' ? overrides.branch : 'main',
    profile: typeof overrides.profile === 'string' ? overrides.profile : 'web',
  }
}

/**
 * Write one local mirror directory.
 *
 * @param {string} root @param {string} name @param {Record<string, string>} files
 * @returns {Promise<string>}
 */
async function mirror(root, name, files) {
  const directory = path.join(root, name)
  await mkdir(directory, { recursive: true })
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(directory, ...rel.split('/'))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
  }
  return directory
}

/**
 * A manifest shaped like the one the engine writes.
 *
 * @param {string} profile @param {string} device @param {{ id: string, name: string, branch: string }} [environment]
 * @returns {string}
 */
function manifest(profile, device, environment) {
  return `${JSON.stringify({
    schemaVersion: 4,
    device,
    profile,
    ...(environment === undefined ? {} : { environment }),
    updatedAt: new Date().toISOString(),
    files: {},
    data: {},
  }, null, 2)}\n`
}

/** The files of one small web profile snapshot. */
function snapshotFiles() {
  return {
    'manifest.json': manifest('web', 'host-a', { id: 'main', name: 'Main', branch: 'main' }),
    'profiles/web/package.json': '{"name":"web"}\n',
    'profiles/web/cordis.patch.yml': '# patch\n',
  }
}

/**
 * The index a channel currently holds, read from the fake server storage.
 *
 * @param {Awaited<ReturnType<typeof startWebdav>>} server @param {string} [branch]
 * @returns {Promise<Record<string, any>>}
 */
async function remoteIndex(server, branch = 'main') {
  const text = await readFile(path.join(server.files, ...branch.split('/'), 'index.json'), 'utf8')
  return JSON.parse(text)
}

test('an empty remote reports that the channel has no snapshot yet', async (t) => {
  const { root, server } = await lab(t)
  const directory = await mirror(root, 'mirror-a', {})
  const fetched = await fetchSnapshot(connection(server), { mirrorDir: directory })
  assert.equal(fetched.snapshot, false)
  assert.equal(fetched.targetMissing, true, 'the channel directory does not exist yet')
  assert.equal(fetched.remoteEmpty, true, 'the base collection holds nothing at all')
  assert.deepEqual(fetched.adopted, [])
  assert.deepEqual(fetched.removed, [])
  assert.match(fetched.notes[0], /no snapshot/i)
  assert.equal(fetched.index, undefined)
})

test('a first upload seeds the channel and another device downloads the same files', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  const published = await publishSnapshot(connection(server), { mirrorDir: a })
  assert.deepEqual(published, { pushed: true, seeded: true, uploaded: 3, removed: 0, conflict: false })

  const index = await remoteIndex(server)
  assert.equal(index.schemaVersion, 1)
  assert.equal(index.profile, 'web')
  assert.equal(index.device, 'host-a')
  assert.deepEqual(index.environment, { id: 'main', name: 'Main', branch: 'main' })
  assert.match(index.revision, /^[0-9a-f]{16}$/)
  assert.deepEqual(Object.keys(index.files).sort(), ['manifest.json', 'profiles/web/cordis.patch.yml', 'profiles/web/package.json'])
  assert.ok(index.files['profiles/web/package.json'].etag, 'the ETag the server returned is recorded')
  const writes = server.log.filter((entry) => entry.method === 'PUT')
  assert.equal(writes[writes.length - 1].path, '/main/index.json', 'the index is the commit point and is written last')

  const probed = await probe(connection(server))
  assert.equal(probed.snapshot, true)
  assert.equal(probed.targetMissing, false)
  assert.equal(probed.index.revision, index.revision)

  const b = await mirror(root, 'mirror-b', { '.git/config': 'bare = false\n', 'profiles/web/old.json': '{}\n' })
  const fetched = await fetchSnapshot(connection(server), { mirrorDir: b })
  assert.equal(fetched.snapshot, true)
  assert.deepEqual(fetched.adopted.sort(), ['manifest.json', 'profiles/web/cordis.patch.yml', 'profiles/web/package.json'])
  assert.deepEqual(fetched.removed, ['profiles/web/old.json'])
  assert.equal(await readFile(path.join(b, 'profiles/web/package.json'), 'utf8'), '{"name":"web"}\n')
  assert.equal(await exists(path.join(b, '.git/config')), true, 'a download never touches the mirror git directory')
  assert.equal(await exists(path.join(b, 'profiles/web/old.json')), false, 'a file the snapshot does not carry is removed')
})

test('a second upload sends only the changed file and deletes a file the mirror dropped', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  await publishSnapshot(connection(server), { mirrorDir: a })
  const before = await remoteIndex(server)
  server.log.length = 0

  await writeFile(path.join(a, 'profiles/web/package.json'), '{"name":"web","version":"2"}\n')
  await rm(path.join(a, 'profiles/web/cordis.patch.yml'))
  const published = await publishSnapshot(connection(server), { mirrorDir: a, previousIndex: before })
  assert.equal(published.pushed, true)
  assert.equal(published.uploaded, 1)
  assert.equal(published.removed, 1)
  assert.equal(published.conflict, false)
  const puts = server.log.filter((entry) => entry.method === 'PUT').map((entry) => entry.path).sort()
  assert.deepEqual(puts, ['/main/index.json', '/main/profiles/web/package.json'], 'unchanged files are not uploaded again')
  assert.deepEqual(server.log.filter((entry) => entry.method === 'DELETE').map((entry) => entry.path), ['/main/profiles/web/cordis.patch.yml'])
  const after = await remoteIndex(server)
  assert.deepEqual(Object.keys(after.files).sort(), ['manifest.json', 'profiles/web/package.json'])
  assert.notEqual(after.revision, before.revision)
})

test('an upload based on a stale index reports a conflict and writes nothing', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  await publishSnapshot(connection(server), { mirrorDir: a })
  const seenByA = await remoteIndex(server)

  const b = await mirror(root, 'mirror-b', snapshotFiles())
  await writeFile(path.join(b, 'profiles/web/package.json'), '{"name":"web","by":"b"}\n')
  const fromB = await publishSnapshot(connection(server), { mirrorDir: b, previousIndex: seenByA })
  assert.equal(fromB.pushed, true)
  const afterB = await remoteIndex(server)
  assert.notEqual(afterB.revision, seenByA.revision)

  server.log.length = 0
  await writeFile(path.join(a, 'profiles/web/cordis.patch.yml'), '# patch v2\n')
  const stale = await publishSnapshot(connection(server), { mirrorDir: a, previousIndex: seenByA })
  assert.deepEqual(stale, { pushed: false, seeded: false, uploaded: 0, removed: 0, conflict: true })
  assert.deepEqual(server.log.map((entry) => entry.method), ['GET'], 'a stale upload only reads the index')
  assert.deepEqual(await remoteIndex(server), afterB, 'the newer snapshot is untouched')
})

test('a wrong password is reported as an authentication failure without leaking it', async (t) => {
  const { root, server } = await lab(t)
  await mirror(root, 'mirror-a', snapshotFiles())
  await assert.rejects(
    probe(connection(server, { password: 'wrong-pass' })),
    (error) => {
      assert.ok(error instanceof BackendError, 'the transport reports a backend failure')
      assert.equal(error.blocked, 'auth')
      assert.match(error.message, /401/)
      assert.ok(!error.message.includes('wrong-pass'))
      assert.ok(!error.message.includes(PASSWORD))
      return true
    },
  )
})

test('a server that refuses PROPFIND is reported as unsupported rather than unreachable', async (t) => {
  const { root, server } = await lab(t)
  await mirror(root, 'mirror-a', snapshotFiles())
  server.failNext('PROPFIND', 405)
  await assert.rejects(probe(connection(server)), (error) => {
    assert.equal(error.blocked, 'unsupported')
    assert.match(error.message, /405/)
    return true
  })
})

test('a closed server is reported as unreachable', async (t) => {
  const { root, server } = await lab(t)
  const directory = await mirror(root, 'mirror-a', snapshotFiles())
  const url = server.url
  await server.close()
  await assert.rejects(
    fetchSnapshot(connection(server, { url }), { mirrorDir: directory }),
    (error) => {
      assert.equal(error.blocked, 'unreachable')
      return true
    },
  )
})

test('a remote index that is not JSON is reported as corrupt', async (t) => {
  const { server } = await lab(t)
  await mkdir(path.join(server.files, 'main'), { recursive: true })
  await writeFile(path.join(server.files, 'main', 'index.json'), 'not json\n')
  await assert.rejects(probe(connection(server)), (error) => {
    assert.equal(error.blocked, 'corrupt')
    return true
  })
})

test('a snapshot for another profile is refused before the mirror is touched', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  await publishSnapshot(connection(server), { mirrorDir: a })
  const b = await mirror(root, 'mirror-b', {})
  const fetched = await fetchSnapshot(connection(server, { profile: 'work' }), { mirrorDir: b })
  assert.equal(fetched.profileMismatch, 'web')
  assert.deepEqual(fetched.adopted, [])
  assert.deepEqual(await readdir(b), [], 'a foreign snapshot never writes into the mirror')
})

test('discovery lists the channels of this profile and a removal takes one away', async (t) => {
  const { root, server } = await lab(t)
  const main = await mirror(root, 'mirror-main', snapshotFiles())
  await publishSnapshot(connection(server), { mirrorDir: main })
  const home = await mirror(root, 'mirror-home', {
    'manifest.json': manifest('web', 'host-b', { id: 'env/home lab', name: 'Home lab', branch: 'env/home lab' }),
    'profiles/web/package.json': '{"name":"web","from":"home"}\n',
  })
  await publishSnapshot(connection(server, { branch: 'env/home lab' }), { mirrorDir: home })

  await mkdir(path.join(server.files, 'not-a-channel'), { recursive: true })
  await writeFile(path.join(server.files, 'not-a-channel', 'notes.txt'), 'hello\n')

  const listed = await listTargets(connection(server))
  assert.deepEqual(listed.targets.map((target) => target.name), ['env/home lab', 'main'], 'a nested channel and the default one are both found, a plain folder is not')
  const homeRow = listed.targets[0]
  assert.equal(homeRow.device, 'host-b')
  assert.equal(homeRow.manifest.profile, 'web')
  assert.match(homeRow.indexSha, /^[0-9a-f]{16}$/)
  assert.ok(!Number.isNaN(Date.parse(homeRow.updatedAt)))

  assert.deepEqual(await deleteTarget(connection(server), 'env/home lab'), { ok: true, removed: true })
  const after = await listTargets(connection(server))
  assert.deepEqual(after.targets.map((target) => target.name), ['main'])
  assert.deepEqual(await deleteTarget(connection(server), 'env/home lab'), { ok: true, removed: false }, 'removing a channel that is already gone is not a failure')
})

test('an upload that hits a server error stops before the index is published', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  server.failPath('/main/profiles/web/package.json', 503)
  await assert.rejects(publishSnapshot(connection(server), { mirrorDir: a }), (error) => {
    assert.equal(error.blocked, 'server')
    assert.match(error.message, /503/)
    return true
  })
  assert.equal(
    await exists(path.join(server.files, 'main', 'index.json')),
    false,
    'a failed upload never publishes half a snapshot',
  )
})

test('a server that refuses to delete a collection has it removed file by file', async (t) => {
  const { root, server } = await lab(t)
  const a = await mirror(root, 'mirror-a', snapshotFiles())
  await publishSnapshot(connection(server), { mirrorDir: a })
  server.failNext('DELETE', 405)
  assert.deepEqual(await deleteTarget(connection(server), 'main'), { ok: true, removed: true })
  assert.equal(await exists(path.join(server.files, 'main')), false, 'the channel is gone after the file-by-file removal')
})

test('the remote target is described without credentials', () => {
  assert.equal(describe({ url: 'https://dav.example.com/dsh/', branch: 'env/home lab' }), 'WebDAV https://dav.example.com/dsh/env/home lab')
  assert.equal(describe({ url: 'https://dav.example.com/dsh', branch: '' }), 'WebDAV https://dav.example.com/dsh')
  assert.equal(describe({}), 'WebDAV (not configured)')
})
