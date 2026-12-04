import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

const repo = path.join(import.meta.dirname, '..', '..')
const client = await readFile(path.join(repo, 'client.js'), 'utf8')
const host = await readFile(path.join(repo, 'index.js'), 'utf8')
const engine = await readFile(path.join(repo, 'lib', 'engine.js'), 'utf8')
const localeEn = JSON.parse(await readFile(path.join(repo, 'locale', 'en.json'), 'utf8'))
const localeZh = JSON.parse(await readFile(path.join(repo, 'locale', 'zh.json'), 'utf8'))
const { KNOWN_DATA_PATHS } = await import('../../lib/data.js')

/**
 * Slice a template/object literal out of the client source.
 * @param {string} startMarker
 * @param {string} endMarker
 */
function sliceBetween(startMarker, endMarker) {
  const start = client.indexOf(startMarker)
  assert.notEqual(start, -1, `client.js contains ${startMarker}`)
  const from = start + startMarker.length
  const end = client.indexOf(endMarker, from)
  assert.notEqual(end, -1, `client.js contains ${endMarker} after ${startMarker}`)
  return client.slice(from, end)
}

/** The CSS template literal. */
const css = (() => {
  const start = client.indexOf('const CSS = `')
  assert.notEqual(start, -1, 'the stylesheet lives in a CSS template literal')
  const from = start + 'const CSS = `'.length
  const end = client.indexOf('`', from)
  assert.notEqual(end, -1, 'the stylesheet template closes')
  return client.slice(from, end)
})()

const enBlock = sliceBetween('const EN = {', 'const ZH = {')
const zhBlock = sliceBetween('const ZH = {', 'const CSS = `')

/**
 * Parse a flat translation object literal's `'source': 'target'` entries.
 * @param {string} block
 * @returns {Map<string, string>}
 */
function dictionary(block) {
  const entries = new Map()
  for (const match of block.matchAll(/^\s*'((?:[^'\\]|\\.)*)':\s*'(.*)',?\s*$/gm)) {
    entries.set(match[1], match[2])
  }
  assert.ok(entries.size > 0, 'a translation block is not empty')
  return entries
}

const en = dictionary(enBlock)
const zh = dictionary(zhBlock)

/** The reference-list identifiers, mapped to the label the page translates. */
const knownLabels = (() => {
  const block = sliceBetween('const KNOWN_LABEL = {', '}')
  const labels = new Map()
  for (const match of block.matchAll(/^\s*(\w+): '((?:[^'\\]|\\.)*)',?\s*$/gm)) labels.set(match[1], match[2])
  assert.ok(labels.size > 0, 'the page labels its reference entries')
  return labels
})()

/** @param {string} value */
function placeholders(value) {
  return [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort()
}

/** Every dot path in a nested JSON object. */
function paths(value, prefix = '') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key))
}

test('the stylesheet only uses theme tokens, never literal colors', () => {
  const literals = css.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? []
  assert.deepEqual(literals, [], 'a literal color cannot follow the active theme')
})

test('the primary button takes its fill and its label from the design system', () => {
  const rule = css.match(/\.dsh-sync__button--primary \{[^}]*\}/)
  assert.ok(rule, 'the primary button rule is present')
  assert.match(rule[0], /background: var\(--dsw-alias-button-primary-fill/)
  assert.match(rule[0], /color: var\(--dsw-alias-label-primary-foreground/)
})

test('a disabled button matches the built-in button affordance', () => {
  assert.match(css, /\.dsh-sync__button:disabled \{[^}]*opacity: 0\.4/)
  assert.match(css, /\.dsh-sync__button:disabled \{[^}]*cursor: not-allowed/)
})

test('hover feedback is gated so touch devices do not inherit it', () => {
  assert.match(css, /@media \(hover: hover\) \{ \.dsh-sync__button--primary:hover:not\(:disabled\)/)
})

test('a long branch head message is shortened and kept in a hover title', () => {
  assert.match(client, /const HEAD_MESSAGE_LIMIT = \d+/, 'the page caps the commit message it shows inline')
  assert.match(
    client,
    /title: head\.truncated \? head\.full : undefined/,
    'the full commit message stays available on hover instead of widening the status row',
  )
})

test('English and Chinese dictionaries carry the same keys and placeholders', () => {
  assert.deepEqual([...en.keys()].sort(), [...zh.keys()].sort(), 'no translation may be missing on either side')
  for (const [key, english] of en) {
    assert.deepEqual(
      placeholders(english),
      placeholders(zh.get(key)),
      `placeholders of "${key}" match between the languages`,
    )
  }
})

test('every literal the page translates exists in both dictionaries', () => {
  const used = new Set([...client.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)].map((match) => match[1]))
  assert.ok(used.size > 0, 'the page translates its labels through t()')
  for (const key of used) {
    assert.ok(en.has(key), `en dictionary defines "${key}"`)
    assert.ok(zh.has(key), `zh dictionary defines "${key}"`)
  }
})

test('the bundle metadata is localized and points at the shipped manuals', async () => {
  assert.deepEqual(paths(localeEn).sort(), paths(localeZh).sort(), 'both locale files describe the same fields')
  const manuals = { en: 'README.md', zh: 'README-zh.md' }
  for (const [locale, meta] of [['en', localeEn.meta], ['zh', localeZh.meta]]) {
    assert.ok(String(meta.title).trim(), `${locale} has a title`)
    assert.ok(String(meta.description).trim(), `${locale} has a description`)
    assert.equal(meta.detail, manuals[locale], `${locale} points at its language manual`)
    await assert.doesNotReject(readFile(path.join(repo, meta.detail), 'utf8'), `${locale} manual exists`)
  }
})

test('every offered plugin-data path has a label translated on both sides', () => {
  for (const entry of KNOWN_DATA_PATHS) {
    const label = knownLabels.get(entry.id)
    assert.ok(label, `client.js labels the reference entry "${entry.id}"`)
    assert.ok(en.has(label), `en dictionary translates "${label}"`)
    assert.ok(zh.has(label), `zh dictionary translates "${label}"`)
  }
})

test('the page and the host agree on the route path', () => {
  const pagePath = client.match(/const API = '([^']+)'/)?.[1]
  const hostPath = host.match(/const API_PATH = '([^']+)'/)?.[1]
  assert.equal(pagePath, '/settings-sync/api')
  assert.equal(pagePath, hostPath, 'a renamed route would break the page silently')
})

test('the page calls exactly the methods the host dispatches', () => {
  const called = new Set([...client.matchAll(/\bpost\(\s*'([A-Za-z]+)'/g)].map((match) => match[1]))
  const handled = new Set([...host.matchAll(/\bcase '([A-Za-z]+)':/g)].map((match) => match[1]))
  assert.deepEqual([...called].sort(), [...handled].sort())
})

test('the page, the host, and the engine agree on the upload-interval keys', () => {
  for (const key of ['uploadIntervalValue', 'uploadIntervalUnit']) {
    assert.ok(client.includes(key), `the settings page reads and writes ${key}`)
    assert.ok(host.includes(key), `the host forwards ${key} to the engine`)
    assert.ok(engine.includes(key), `the engine stores ${key}`)
  }
  assert.doesNotMatch(
    client,
    /debounceMs/,
    'the page no longer offers the millisecond quiet period the interval replaced',
  )
})

test('the version list offers both filter dimensions and sends them to the host', () => {
  const call = client.match(/post\(\s*'history',[\s\S]*?\n\s*\}\)/)?.[0]
  assert.ok(call, 'the page asks the host for versions')
  assert.match(call, /from:/, 'the day range start reaches the host')
  assert.match(call, /to:/, 'the day range end reaches the host')
  assert.match(call, /compatibility:/, 'the verdict filter reaches the host')
  assert.equal((client.match(/type: 'date'/g) ?? []).length, 2, 'both ends of the day are picked as dates')
  assert.match(client, /VERSION_STATUSES\.map/, 'every plugin verdict is offered as a switch')
  assert.match(host, /compatibility: params\.compatibility/, 'the route forwards the verdict filter')
})

test('a blocked answer reaches the page as a result, not a transport error', async () => {
  // The page renders a confirmation box from `blocked`; a throw would replace
  // every confirmation with a raw message.
  const body = sliceBetween('async function post(method, params) {', '\n        function SyncSection(')
  const post = new Function('fetch', 'API', `return async function post(method, params) {${body}`)
  const answer = (payload, ok = true) => async () => ({ ok, status: 200, json: async () => payload })

  const blocked = await post(answer({ ok: false, data: { ok: false, blocked: 'confirm', willWrite: ['package.json'] } }), '/settings-sync/api')('pull', {})
  assert.equal(blocked.blocked, 'confirm', 'the confirmation data survives')
  assert.deepEqual(blocked.willWrite, ['package.json'])

  const refused = await post(answer({ ok: false, data: { ok: false, blocked: 'no-snapshot' } }), '/settings-sync/api')('pull', {})
  assert.equal(refused.blocked, 'no-snapshot', 'a refusal without a consent field is still a result the page can render')
  await assert.rejects(
    post(answer({ ok: false, data: { ok: false, blocked: 'confirm' } }, false), '/settings-sync/api')('pull', {}),
    /HTTP 200/,
    'a transport failure is not mistaken for a refusal',
  )
})

test('the page reads the configuration difference without writing anything', () => {
  assert.match(
    client,
    /post\('pull', \{ dryRun: true, withPatch: true \}\)/,
    'the pending diff is a dry run, so the button can never apply it',
  )
  assert.match(
    client,
    /post\('restoreVersion', \{ commit: version\.hash, dryRun: true, withPatch: true \}\)/,
    'the restore preview carries the patch instead of costing a second worktree',
  )
  assert.match(
    client,
    /renderChangeSet\(restoreCandidate\.changes, t\(/,
    'the restore confirmation renders the difference it would write',
  )
  // Both disclosures stay closed until they are opened: a lockfile rewrite must
  // not flood the page or a confirmation dialog.
  assert.match(
    client,
    /h\(\s*'details',\s*\{ className: 'dsh-sync__details' \},/,
    'the change set opens from a summary instead of printing every file at once',
  )
  assert.match(
    client,
    /h\(\s*'details',\s*null,\s*h\('summary', null, head\),/,
    'each file discloses its own patch',
  )
  assert.doesNotMatch(
    client,
    /open: true/,
    'no disclosure starts open',
  )
})

test('the page treats a refused operation as data, not as a failed request', () => {
  const post = sliceBetween('async function post(', 'function SyncSection()')
  assert.match(post, /if \(!response\.ok\) throw/, 'a failed request is still an error')
  assert.match(post, /return payload\.data/, 'the caller receives the refusal payload')
  assert.doesNotMatch(
    post,
    /payload\s*\?\.\s*ok\s*===\s*false/,
    'the route answers a refusal with HTTP 200 and ok:false; failing there hides every confirmation',
  )
})

test('every CSS class is used by the page and every page class is styled', () => {
  const styled = new Set([...css.matchAll(/\.(dsh-sync__[a-z0-9-]+)/g)].map((match) => match[1]))
  const used = new Set(
    [...client.matchAll(/\bdsh-sync__[a-z0-9-]+/g)]
      .map((match) => match[0])
      .filter((token) => token !== 'dsh-sync__'),
  )
  assert.deepEqual([...used].sort(), [...styled].sort(), 'dead styles and unstyled elements are both defects')
})
