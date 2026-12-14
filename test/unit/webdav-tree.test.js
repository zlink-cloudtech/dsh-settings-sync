import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  buildIndex,
  channelRelativePath,
  channelUrl,
  credentialsHeader,
  httpErrorFrom,
  indexName,
  parseMultistatus,
  planDownload,
  planUpload,
  walkMirror,
} from '../../lib/backends/webdav-tree.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'

/** One temporary directory for a test. */
async function root(t, label) {
  const directory = await makeRoot(label)
  t.after(() => cleanupRoot(directory, t))
  return directory
}

/** @param {string} value @returns {string} */
function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** @param {string} directory @param {string} rel @param {string} content */
async function writeFileAt(directory, rel, content) {
  const target = path.join(directory, ...rel.split('/'))
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content, 'utf8')
}

test('the index file is named index.json', () => {
  assert.equal(indexName, 'index.json')
})

test('a mirror walk describes snapshot files and skips git plumbing, the index and temporary files', async (t) => {
  const directory = await root(t, 'webdav-walk')
  await writeFileAt(directory, '.git/config', 'bare = false\n')
  await writeFileAt(directory, 'index.json', '{}\n')
  await writeFileAt(directory, 'manifest.json', '{"profile":"web"}\n')
  await writeFileAt(directory, 'profiles/web/package.json', '{"name":"web"}\n')
  await writeFileAt(directory, 'profiles/web/cordis.patch.yml', 'patch\n')
  await writeFileAt(directory, 'profiles/web/settings.json.part.tmp', 'tmp\n')
  const files = await walkMirror(directory)
  assert.deepEqual(Object.keys(files).sort(), [
    'manifest.json',
    'profiles/web/cordis.patch.yml',
    'profiles/web/package.json',
  ], 'the mirror holds the snapshot, never the git directory, the remote index or a half-written file')
  assert.equal(files['profiles/web/package.json'].sha256, sha256('{"name":"web"}\n'))
  assert.equal(files['profiles/web/package.json'].bytes, 15)
})

test('a mirror walk of a directory that does not exist is empty', async (t) => {
  const directory = await root(t, 'webdav-walk-missing')
  assert.deepEqual(await walkMirror(path.join(directory, 'nope')), {})
  assert.deepEqual(await walkMirror(''), {})
})

test('a mirror walk keeps a profiles file that happens to be named index.json', async (t) => {
  const directory = await root(t, 'webdav-walk-nested-index')
  await writeFileAt(directory, 'profiles/web/index.json', '{}\n')
  const files = await walkMirror(directory)
  assert.deepEqual(Object.keys(files), ['profiles/web/index.json'])
})

test('an index revision depends on the file digests, not on the order they were added', () => {
  const files = {
    'profiles/web/package.json': { sha256: sha256('a'), bytes: 1 },
    'manifest.json': { sha256: sha256('b'), bytes: 1 },
  }
  const first = buildIndex({ profile: 'web', device: 'host-a', environment: { id: 'main', name: 'Main' }, files })
  const reordered = buildIndex({
    profile: 'web',
    device: 'host-a',
    environment: { id: 'main', name: 'Main' },
    files: { 'manifest.json': files['manifest.json'], 'profiles/web/package.json': files['profiles/web/package.json'] },
  })
  assert.equal(first.revision, reordered.revision)
  assert.match(first.revision, /^[0-9a-f]{16}$/, 'the revision a reader sees is short and hex')
  assert.equal(first.schemaVersion, 1)
  assert.equal(first.profile, 'web')
  assert.equal(first.device, 'host-a')
  assert.deepEqual(first.environment, { id: 'main', name: 'Main' })
  assert.ok(!Number.isNaN(Date.parse(first.updatedAt)), 'the index carries an ISO timestamp')
  const other = buildIndex({ profile: 'web', files: { 'manifest.json': { sha256: sha256('c'), bytes: 1 } } })
  assert.notEqual(other.revision, first.revision, 'different content produces a different revision')
})

test('an index keeps the ETag a server returned and drops an empty one', () => {
  const index = buildIndex({
    profile: 'web',
    files: {
      'manifest.json': { sha256: sha256('a'), bytes: 1, etag: '"abc"' },
      'profiles/web/package.json': { sha256: sha256('b'), bytes: 2, etag: '' },
    },
  })
  assert.equal(index.files['manifest.json'].etag, '"abc"')
  assert.equal('etag' in index.files['profiles/web/package.json'], false)
  assert.equal('device' in index, false, 'a device that was not given is not invented')
})

test('an upload plan puts new and changed files and removes only the paths the remote index lists', () => {
  const local = {
    'manifest.json': { sha256: 'same', bytes: 1 },
    'profiles/web/package.json': { sha256: 'new', bytes: 2 },
    'profiles/web/added.json': { sha256: 'added', bytes: 3 },
  }
  const remote = {
    'manifest.json': { sha256: 'same', bytes: 1 },
    'profiles/web/package.json': { sha256: 'old', bytes: 2 },
    'profiles/web/gone.json': { sha256: 'gone', bytes: 4 },
  }
  const plan = planUpload(local, remote)
  assert.deepEqual(plan.put.map((entry) => entry.rel), [
    'profiles/web/added.json',
    'profiles/web/package.json',
  ], 'an unchanged file is not uploaded again')
  assert.deepEqual(plan.remove, ['profiles/web/gone.json'], 'a file the remote index lists and the mirror does not is removed')
  assert.deepEqual(planUpload({}, remote).remove, Object.keys(remote).sort())
  assert.deepEqual(planUpload({}, {}), { put: [], remove: [] })
})

test('a download plan fetches missing and changed files and removes only stale snapshot files', () => {
  const remote = {
    'manifest.json': { sha256: 'same', bytes: 1 },
    'profiles/web/package.json': { sha256: 'new', bytes: 2 },
  }
  const local = {
    'manifest.json': { sha256: 'same', bytes: 1 },
    'profiles/web/package.json': { sha256: 'old', bytes: 2 },
    'profiles/web/old.json': { sha256: 'old', bytes: 3 },
    '.git/config': { sha256: 'git', bytes: 4 },
    'notes.txt': { sha256: 'note', bytes: 5 },
  }
  const plan = planDownload(remote, local)
  assert.deepEqual(plan.get.map((entry) => entry.rel), ['profiles/web/package.json'])
  assert.deepEqual(plan.remove, ['profiles/web/old.json'], 'the mirror keeps its git directory and any file outside the snapshot namespace')
  assert.deepEqual(planDownload({}, {}), { get: [], remove: [] })
  assert.deepEqual(planDownload({}, local).get, [], 'a snapshot with no files has nothing to fetch')
})

test('a multistatus body is read whatever prefix its server uses', () => {
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<D:multistatus xmlns:D="DAV:">',
    '<D:response><D:href>/dav/main/</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status>',
    '<D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>',
    '<d:response><d:href>/dav/main/index.json</d:href><d:propstat><d:prop>',
    '<d:resourcetype/><d:getetag>"abc"</d:getetag></d:prop></d:propstat></d:response>',
    '<response><href>/dav/env/home%20lab/</href><propstat><prop><resourcetype>',
    '<collection/></resourcetype></prop></propstat></response>',
    '</D:multistatus>',
  ].join('')
  const { hrefs } = parseMultistatus(xml)
  assert.deepEqual(hrefs, [
    { href: '/dav/main/', isCollection: true },
    { href: '/dav/main/index.json', isCollection: false },
    { href: '/dav/env/home lab/', isCollection: true },
  ], 'a prefix difference or an encoded name must not hide a collection')
  assert.deepEqual(parseMultistatus(''), { hrefs: [] })
  assert.deepEqual(parseMultistatus(undefined), { hrefs: [] })
})

test('a branch maps to nested, percent-encoded URL paths', () => {
  assert.equal(channelRelativePath('main'), 'main')
  assert.equal(channelRelativePath('env/home lab'), 'env/home%20lab')
  assert.equal(channelRelativePath('env/我的 环境'), 'env/%E6%88%91%E7%9A%84%20%E7%8E%AF%E5%A2%83')
  assert.equal(channelRelativePath('/env/home-lab/'), 'env/home-lab')
  assert.equal(channelRelativePath(''), '')
  assert.equal(channelUrl('https://dav.example.com/dsh/', 'env/home-lab'), 'https://dav.example.com/dsh/env/home-lab')
  assert.equal(channelUrl('https://dav.example.com/dsh', ''), 'https://dav.example.com/dsh')
})

test('an HTTP failure is classified and its URL is shown without credentials', () => {
  const base = { method: 'PUT', url: 'https://dav.example.com/dsh/main/index.json' }
  assert.deepEqual(httpErrorFrom({ ...base, status: 401 }), {
    blocked: 'auth',
    message: 'WebDAV PUT https://dav.example.com/dsh/main/index.json was refused with 401 (unauthorized)',
  })
  assert.equal(httpErrorFrom({ ...base, status: 403 }).blocked, 'auth')
  assert.equal(httpErrorFrom({ ...base, status: 404 }).blocked, 'not-found')
  assert.equal(httpErrorFrom({ ...base, status: 405 }).blocked, 'unsupported')
  assert.equal(httpErrorFrom({ ...base, status: 501 }).blocked, 'unsupported')
  assert.equal(httpErrorFrom({ ...base, status: 409 }).blocked, 'conflict')
  assert.equal(httpErrorFrom({ ...base, status: 412 }).blocked, 'precondition')
  assert.equal(httpErrorFrom({ ...base, status: 423 }).blocked, 'locked')
  assert.equal(httpErrorFrom({ ...base, status: 507 }).blocked, 'quota')
  assert.equal(httpErrorFrom({ ...base, status: 413 }).blocked, 'quota')
  assert.equal(httpErrorFrom({ ...base, status: 503 }).blocked, 'server')
  assert.equal(httpErrorFrom({ ...base, status: 302 }).blocked, 'unsupported')
  assert.equal(httpErrorFrom({ ...base, status: 405 }).message, 'WebDAV PUT https://dav.example.com/dsh/main/index.json was refused with 405 (method not allowed)')
  const withCredentials = httpErrorFrom({ ...base, url: 'https://dev:' + 'hunter2' + '@dav.example.com/dsh/main/index.json', status: 401 })
  assert.ok(!withCredentials.message.includes('hunter2'), 'a password must never reach a message')
  assert.ok(!withCredentials.message.includes('dev:'), 'a user name in the address must never reach a message')
  assert.equal(withCredentials.message, 'WebDAV PUT https://dav.example.com/dsh/main/index.json was refused with 401 (unauthorized)')
})

test('Basic credentials are sent only when a user name is configured', () => {
  assert.equal(credentialsHeader('', 'secret'), undefined)
  assert.equal(credentialsHeader(undefined, undefined), undefined)
  assert.equal(credentialsHeader('dev', 'secret'), 'Basic ZGV2OnNlY3JldA==')
  assert.equal(credentialsHeader('dev', ''), 'Basic ZGV2Og==')
  assert.equal(credentialsHeader('用户', '密码'), 'Basic ' + Buffer.from('用户:密码', 'utf8').toString('base64'))
})
