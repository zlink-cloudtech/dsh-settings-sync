import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BACKEND_IDS,
  BackendError,
  backendCapabilities,
  backendName,
  displayTarget,
  normalizeBackend,
  publicConfig,
  redactSecrets,
  remoteConfigured,
  sanitizeUrl,
  validateWebdavUrl,
} from '../../lib/backends/index.js'

test('an unknown backend falls back to git so an upgraded profile keeps working', () => {
  assert.deepEqual([...BACKEND_IDS], ['git', 'webdav'])
  assert.equal(normalizeBackend(undefined), 'git')
  assert.equal(normalizeBackend(''), 'git')
  assert.equal(normalizeBackend('Git'), 'git')
  assert.equal(normalizeBackend('webdav'), 'webdav')
  assert.equal(normalizeBackend('WebDAV'), 'git', 'only the exact stored id selects WebDAV')
  assert.equal(backendName('git'), 'git')
  assert.equal(backendName('webdav'), 'WebDAV')
})

test('the capability flags describe what a WebDAV remote cannot do', () => {
  const git = backendCapabilities('git')
  assert.equal(git.remoteHistory, true)
  assert.equal(git.aheadBehind, true)
  assert.equal(git.atomicPublish, true)
  const webdav = backendCapabilities('webdav')
  assert.equal(webdav.remoteHistory, false, 'a WebDAV collection keeps the current snapshot only')
  assert.equal(webdav.aheadBehind, false)
  assert.equal(webdav.atomicPublish, false)
  assert.equal(webdav.remoteEnvironments, true, 'environments are directories on both backends')
})

test('a stored address never keeps a password the page could echo back', () => {
  assert.equal(sanitizeUrl(' https://dav.example.com/base/ '), 'https://dav.example.com/base')
  assert.equal(sanitizeUrl('https://user:secret@dav.example.com/base'), 'https://dav.example.com/base')
  assert.equal(sanitizeUrl(''), '')
  assert.equal(sanitizeUrl(undefined), '')
})

test('a WebDAV address is validated before it is stored', () => {
  assert.equal(validateWebdavUrl('https://dav.example.com/dsh/'), 'https://dav.example.com/dsh')
  assert.equal(validateWebdavUrl(''), '')
  assert.throws(() => validateWebdavUrl('dav.example.com/dsh'), /absolute http\(s\) URL/)
  assert.throws(() => validateWebdavUrl('ftp://dav.example.com/dsh'), /http:\/\/ or https:\/\//)
  assert.throws(() => validateWebdavUrl('https://user:secret@dav.example.com/dsh'), /their own fields/)
  assert.throws(() => validateWebdavUrl('https://dav.example.com/dsh?x=1'), /query string/)
  assert.throws(() => validateWebdavUrl('https://dav.example.com/dsh#top'), /query string/)
})

test('the target a page shows is a destination without credentials', () => {
  assert.equal(displayTarget({ backend: 'git', repoUrl: 'git@github.com:me/dsh-config.git' }, 'main'), 'git@github.com:me/dsh-config.git')
  assert.equal(
    displayTarget({ backend: 'git', repoUrl: 'https://x-access-token:secret@github.com/me/dsh-config.git' }, 'main'),
    'https://github.com/me/dsh-config.git',
  )
  assert.equal(
    displayTarget({ backend: 'webdav', webdavUrl: 'https://dav.example.com/dsh/', webdavUsername: 'me' }, 'env/home'),
    'https://dav.example.com/dsh/env/home',
  )
  assert.equal(displayTarget({ backend: 'webdav', webdavUrl: '' }, 'main'), '')
  assert.equal(displayTarget({ backend: 'git', repoUrl: '' }, 'main'), '')
})

test('a remote is configured by the address its backend uses', () => {
  assert.equal(remoteConfigured({ backend: 'git', repoUrl: ' /tmp/remote.git ' }), true)
  assert.equal(remoteConfigured({ backend: 'git', repoUrl: '', webdavUrl: 'https://dav.example.com' }), false)
  assert.equal(remoteConfigured({ backend: 'webdav', webdavUrl: ' https://dav.example.com ' }), true)
  assert.equal(remoteConfigured({ backend: 'webdav', webdavUrl: '', repoUrl: 'git@example.com:x.git' }), false)
  assert.equal(remoteConfigured({}), false)
})

test('the configuration handed to the page carries a password flag, never the password', () => {
  const shown = publicConfig({
    backend: 'webdav',
    webdavUrl: 'https://dav.example.com/dsh',
    webdavUsername: 'me',
    webdavPassword: 'hunter2',
    branch: 'main',
  })
  assert.equal(Object.hasOwn(shown, 'webdavPassword'), false)
  assert.equal(shown.webdavPasswordSet, true)
  assert.equal(shown.webdavUsername, 'me')
  assert.equal(publicConfig({ backend: 'git' }).webdavPasswordSet, false)
  assert.equal(publicConfig({ webdavPassword: '' }).webdavPasswordSet, false)
})

test('error text is scrubbed of credentials before it reaches a log or a page', () => {
  const text = redactSecrets(
    'GET https://user:secret@dav.example.com failed with Authorization: Basic dXNlcjpzZWNyZXQ= and password=hunter2',
  )
  assert.doesNotMatch(text, /secret@dav\.example\.com/)
  assert.doesNotMatch(text, /dXNlcjpzZWNyZXQ=/)
  assert.doesNotMatch(text, /hunter2/)
  assert.match(text, /Basic <redacted>/)
})

test('a backend error carries the class the page degrades on', () => {
  const failure = new BackendError('the remote answered with 401', { blocked: 'auth', status: 401 })
  assert.equal(failure.name, 'BackendError')
  assert.equal(failure.blocked, 'auth')
  assert.equal(failure.status, 401)
  assert.equal(new BackendError('x').blocked, 'backend', 'an unclassified failure still has a class')
})
