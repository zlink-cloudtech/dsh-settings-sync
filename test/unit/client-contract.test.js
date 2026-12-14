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

test('the version list pages five rows and pages the filtered matches', () => {
  const call = client.match(/post\(\s*'history',[\s\S]*?\n\s*\}\)/)?.[0]
  assert.ok(call, 'the page asks the host for versions')
  assert.match(client, /VERSION_PAGE_SIZE = 5/, 'a page holds five versions')
  assert.match(call, /page: targetPage/, 'the page number reaches the host')
  assert.match(call, /limit: VERSION_PAGE_SIZE/, 'the host is asked for exactly one page')
  assert.match(
    client,
    /loadVersions\(filterApplied \?\? EMPTY_FILTER, page \+ 1\)/,
    'Next keeps the applied filter, so pages are slices of the filtered matches',
  )
  assert.match(
    client,
    /loadVersions\(filterApplied \?\? EMPTY_FILTER, page - 1\)/,
    'Previous keeps the applied filter too',
  )
  assert.match(client, /loadVersions\(filterDraft, 1\)/, 'applying a filter starts at its first page')
  assert.match(client, /t\('Previous page'\)/, 'the page offers a Previous control')
  assert.match(client, /t\('Next page'\)/, 'the page offers a Next control')
  assert.match(client, /result\.scanLimited === true/, 'a bounded verdict scan reaches the page')
  assert.match(host, /page: params\.page/, 'the route forwards the page number')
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

test('a remote channel whose name is already taken is refused on its row, not after the click', () => {
  assert.match(client, /entry\.nameConflict === true/, 'the row renders the verdict the engine sends with the list')
  assert.match(client, /className: 'dsh-sync__icon-button'/, 'joining is an icon, not a word')
  assert.match(
    css,
    /\.dsh-sync__icon-button \{[^}]*border: 0;[^}]*background: transparent;/,
    'the plus is drawn unframed, like the check and the crossed circle beside it',
  )
  assert.match(client, /className: 'dsh-sync__mark dsh-sync__mark--ok'/, 'a channel this device already has is a check mark')
  assert.match(client, /className: 'dsh-sync__mark dsh-sync__mark--blocked'/, 'a refused row is a crossed circle')
  assert.match(client, /title: refusal/, 'the refusal keeps its reason for the hover')
  assert.match(
    client,
    /joinError\?\.branch === entry\.branch/,
    'a refusal that arrives after the list was read is repeated under the row that was pressed',
  )
})

test('each remote row deletes its own environment, and a remote-only channel needs the branch confirmation', () => {
  assert.match(client, /className: 'dsh-sync__item-actions'/, 'the state glyph and the delete glyph sit in one cluster')
  assert.match(client, /rowIcon\('delete'\)/, 'deletion is a glyph, not a word')
  assert.match(client, /onClick: \(\) => openDelete\(entry\)/, 'the row names the environment it deletes')
  assert.doesNotMatch(client, /t\('Remove environment'\)/, 'the standalone remove button is gone; deletion starts from a row')
  assert.ok(!en.has('Remove environment') && !zh.has('Remove environment'), 'the retired label is gone from both dictionaries')
  assert.match(client, /mode: local === undefined \? 'remote' : 'local'/, 'a row decides whether anything local is removed')
  assert.match(
    client,
    /deleteCandidate\.mode === 'remote' && deleteCandidate\.deleteRemote !== true/,
    'a remote-only deletion stays disabled until the branch is confirmed',
  )
  assert.match(client, /post\('deleteRemoteEnvironment'/, 'a remote-only row prunes the branch through its own route')
  assert.match(client, /dropDiscoveredRow\(candidate\.branch\)/, 'the row disappears once its branch is gone')
  assert.match(css, /\.dsh-sync__item-actions \{/, 'the cluster is laid out in the stylesheet')
  for (const dictionary of [enBlock, zhBlock]) {
    assert.match(dictionary, /'Confirm deleting the remote branch': /, 'both languages ask for the confirmation')
  }
  assert.match(
    client,
    /\? t\('Confirm deleting the remote branch'\)/,
    'the hint above already names the branch, so the checkbox does not repeat it',
  )
})
test('joining a channel only registers it, and the menu stays the one place that switches', () => {
  const joinHandler = sliceBetween('const joinEnvironment = (branch) =>', 'const renameEnvironment = () =>')
  assert.doesNotMatch(joinHandler, /switchEnvironment/, 'the join icon never switches the channel')
  assert.doesNotMatch(joinHandler, /switchCandidate/, 'joining never opens the switch confirmation')
  assert.doesNotMatch(client, /kind: 'join'/, 'the switch dialog has no join mode left')
  assert.match(
    client,
    /t\('Joined \{name\}\. Switch to it in the environment menu above\.'\)/,
    'the notice says the channel is joined but not selected',
  )
  const selectRow = sliceBetween("className: 'dsh-sync__select'", "'Environments on the remote'")
  assert.doesNotMatch(selectRow, /Create environment/, 'creating no longer sits beside the channel select')
  assert.match(
    client,
    /t\('Rename environment'\),[\s\S]{0,600}t\('Create environment'\)/,
    'creating sits to the right of renaming',
  )
})
test('creating asks before it switches, and the answer goes through the normal switch', () => {
  const createHandler = sliceBetween('const createEnvironment = () =>', '/** Take the reader to the environment just created')
  assert.doesNotMatch(createHandler, /switchCandidate/, 'creating no longer asks about switching before the channel exists')
  assert.match(createHandler, /setCreatedEnvironment\(\{ id: result\.environment\.id/, 'the page asks after the channel is registered')
  assert.match(
    client,
    /const switchToCreated = \(\) => \{[\s\S]{0,260}switchTo\(created\.id, created\.name\)/,
    'confirming switches through the same path as the menu',
  )
  assert.match(client, /t\('Stay on the current environment'\)/, 'the reader can stay where they are')
  assert.ok(
    !en.has('Create the environment {name}?') && !zh.has('Create the environment {name}?'),
    'the old pre-create switch question is gone',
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

/** The feedback helpers (constants and pure functions), evaluated outside React so they can be driven directly. */
const feedbackHelpers = (() => {
  const body = sliceBetween('/** Dropdown options on the issue form, in the exact English spelling the form declares. */', 'async function post(method, params) {')
  const factory = new Function(`
    ${body}
    return { REPORT_TYPES, reportTypeLabel, composeEnvironment, buildIssueUrl, ISSUE_URL_MAX }
  `)
  // reportTypeLabel() calls t(); the tests only need the English spelling it returns for the default branch,
  // so a pass-through stub is enough here.
  globalThis.t = (key) => key
  return factory()
})()


test('the feedback form fields match the issue-form template exactly', async () => {
  const yaml = await readFile(path.join(repo, '.github', 'ISSUE_TEMPLATE', 'bug_report.yml'), 'utf8')
  const ids = [...yaml.matchAll(/^ {4}id: (\S+)$/gm)].map((match) => match[1])
  assert.deepEqual(ids, ['report-type', 'summary', 'steps', 'expected', 'logs', 'environment', 'confirm'])

  // GitHub's query-string prefill does not support the "dropdown" field type, only "input" and
  // "textarea" (https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query);
  // report-type must stay a plain text field so the page's selection actually lands in the opened issue.
  const reportTypeBlock = yaml.slice(yaml.indexOf('id: report-type'), yaml.indexOf('id: summary'))
  assert.match(yaml.slice(yaml.indexOf('id: report-type') - 20, yaml.indexOf('id: report-type')), /type: input/, 'report-type is an input field, not a dropdown, so URL prefill reaches it')
  for (const value of feedbackHelpers.REPORT_TYPES) {
    assert.ok(reportTypeBlock.includes(value), `the report-type field names "${value}" as a typical value`)
  }

  for (const method of ['report-type', 'summary', 'steps', 'expected', 'logs', 'environment']) {
    assert.ok(client.includes(`'${method}'`) || client.includes(`.set('${method}'`), `the page references the "${method}" field id`)
  }
})

test('composeEnvironment renders every diagnostics field and never leaks a host path or device identifier', () => {
  const { composeEnvironment } = feedbackHelpers
  const text = composeEnvironment({
    os: 'darwin 24.6.0 (arm64)',
    dshVersion: '0.2.5',
    pluginVersion: '0.6.0',
    nodeVersion: 'v22.8.0',
    gitVersion: 'git version 2.46.0',
    launcher: 'cli',
  })
  assert.match(text, /- OS: darwin 24\.6\.0 \(arm64\)/)
  assert.match(text, /- DSH: 0\.2\.5/)
  assert.match(text, /- dsh-settings-sync: 0\.6\.0/)
  assert.doesNotMatch(text, /\/Users\/|\/home\/|repoUrl|device/i, 'the composed text never names a path, repository URL, or device field')
})

test('composeEnvironment renders a missing field as unknown instead of dropping it', () => {
  const { composeEnvironment } = feedbackHelpers
  const text = composeEnvironment(undefined)
  assert.match(text, /- OS: unknown/)
  assert.match(text, /- DSH: unknown/)
})

test('buildIssueUrl points at the issues/new page with the bug_report template and the drafted fields', () => {
  const { buildIssueUrl } = feedbackHelpers
  const { url, truncated } = buildIssueUrl({
    issuesUrl: 'https://github.com/zlink-cloudtech/dsh-settings-sync/issues/new',
    reportType: 'Bug',
    summary: 'The upload button does nothing.',
    steps: 'Click Upload.',
    expected: '',
    logs: '',
    environment: '- OS: darwin',
    attachEnvironment: true,
  })
  assert.equal(truncated, false)
  assert.match(url, /^https:\/\/github\.com\/zlink-cloudtech\/dsh-settings-sync\/issues\/new\?/)
  const params = new URL(url).searchParams
  assert.equal(params.get('template'), 'bug_report.yml')
  assert.equal(params.get('report-type'), 'Bug')
  assert.equal(params.get('summary'), 'The upload button does nothing.')
  assert.equal(params.get('steps'), 'Click Upload.')
  assert.equal(params.get('environment'), '- OS: darwin')
  assert.ok(!params.has('expected'), 'an empty optional field is left out instead of sent as an empty string')
})

test('buildIssueUrl omits the environment field when the switch is off', () => {
  const { buildIssueUrl } = feedbackHelpers
  const { url } = buildIssueUrl({
    issuesUrl: 'https://github.com/zlink-cloudtech/dsh-settings-sync/issues/new',
    reportType: 'Bug',
    summary: 'x',
    steps: '',
    expected: '',
    logs: '',
    environment: '- OS: darwin',
    attachEnvironment: false,
  })
  assert.ok(!new URL(url).searchParams.has('environment'))
})

test('buildIssueUrl shortens a long report instead of exceeding its length cap, and never shortens the environment section', () => {
  const { buildIssueUrl, ISSUE_URL_MAX } = feedbackHelpers
  const { url, truncated } = buildIssueUrl({
    issuesUrl: 'https://github.com/zlink-cloudtech/dsh-settings-sync/issues/new',
    reportType: 'Bug',
    summary: 'x'.repeat(2000),
    steps: '',
    expected: '',
    logs: 'y'.repeat(20000),
    environment: '- OS: darwin',
    attachEnvironment: true,
  })
  assert.ok(truncated, 'a report this long must be reported as shortened')
  assert.ok(url.length <= ISSUE_URL_MAX, `the final URL (${url.length} chars) stays under the cap`)
  assert.equal(new URL(url).searchParams.get('environment'), '- OS: darwin', 'the environment section is never shortened')
})

test('buildIssueUrl refuses to build a URL without a GitHub repository', () => {
  const { buildIssueUrl } = feedbackHelpers
  assert.throws(() => buildIssueUrl({ issuesUrl: undefined, summary: 'x' }), /missing-repository/)
  assert.throws(() => buildIssueUrl({ issuesUrl: 'https://example.com/issues/new', summary: 'x' }), /missing-repository/)
})

test('the feedback dialog never opens without the reader confirming no credentials are included', () => {
  assert.match(client, /feedback\.confirmed !== true/, 'submitting is refused until the confirmation checkbox is checked')
  assert.match(client, /post\('scanReport', \{ text \}\)/, 'the drafted report is scanned by the host before any URL opens')
})

test('the environment section starts read-only and collapsed, and can be unlocked and restored', () => {
  assert.match(client, /readOnly: !envEditable/, 'the environment textarea starts read-only until Edit is pressed')
  assert.match(
    client,
    /h\(\s*'details',\s*\{ className: 'dsh-sync__details' \},\s*h\('summary', null, t\('Automatically collected environment information'\)\),/,
    'the environment section is a disclosure, not shown open by default',
  )
  assert.match(client, /disabled: !envDirty/, 'restoring the collected values is only offered after an edit')
})

test('only a bug report shows steps, expected behavior, and log fields; the description label and placeholder adapt to the type', () => {
  assert.match(client, /isBugReport\(feedback\.reportType\) *$/m, 'the three bug-only fields are gated behind isBugReport')
  assert.match(client, /summaryLabel\(feedback\.reportType\)/, 'the description field label adapts to the report type')
  assert.match(client, /summaryPlaceholder\(feedback\.reportType\)/, 'the description field placeholder adapts to the report type')
  assert.match(
    client,
    /updateFeedback\(isBugReport\(reportType\) \? \{ reportType \} : \{ reportType, steps: '', expected: '', logs: '' \}\)/,
    'switching away from Bug clears the fields only Bug uses, so a later switch back starts clean',
  )
})


/**
 * The backend helpers (pure constants and functions), evaluated outside React so
 * their decisions can be driven directly.
 */
const backendHelpers = (() => {
  const body = 'const backendOf = ' + sliceBetween('const backendOf = ', 'async function post(method, params) {')
  const factory = new Function(
    body + '\nreturn { backendOf, backendLabel, configPatch, hasUnuploaded }\n',
  )
  globalThis.t = (key) => key
  return factory()
})()

test('the repository card offers a sync backend and shows only the fields that backend needs', () => {
  assert.match(client, /t\('Sync backend'\)/, 'the card names the backend choice')
  assert.match(
    client,
    /h\('option', \{ value: 'git' \}, t\('Git repository'\)\)/,
    'the git backend is offered under its own name',
  )
  assert.match(client, /h\('option', \{ value: 'webdav' \}, t\('WebDAV'\)\)/, 'the WebDAV backend is offered too')
  assert.match(
    client,
    /backend === 'webdav' \? webdavFields\(\) : gitField\(\)/,
    'the card renders one backend',
  )
  const webdav = sliceBetween('const webdavFields = () => h(', 'const gitField = () => h(')
  for (const label of ["t('WebDAV address')", "t('User name')", "t('Password')"]) {
    assert.ok(webdav.includes(label), 'the WebDAV form includes ' + label)
  }
  assert.ok(webdav.includes("placeholder: 'https://dav.example.com/dsh'"), 'the address field shows an example address')
  assert.match(webdav, /PUT, PROPFIND, MKCOL, and DELETE/, 'the card states which methods the server must support')
  assert.match(webdav, /self-signed certificates are not supported/, 'the card states which certificates are refused')
  assert.match(webdav, /credentials are stored on this device/, 'the card says the credentials never leave this device')
  assert.doesNotMatch(webdav, /t\('Remote URL'\)/, 'the git address is not shown for WebDAV')
  const git = sliceBetween('const gitField = () => h(', 'React.useEffect(() => {')
  assert.match(git, /t\('Remote URL'\)/, 'the git backend keeps its repository address field')
  assert.match(git, /placeholder: 'git@github\.com:me\/dsh-config\.git'/, 'the git address keeps its example')
  assert.doesNotMatch(git, /WebDAV/, 'the WebDAV fields are not shown for git')
})

test('the WebDAV password is write-only, and the page shows whether one is saved instead of echoing it', () => {
  assert.match(client, /type: 'password'/, 'the password field masks what is typed')
  assert.match(client, /status\?\.config\?\.webdavPasswordSet === true/, 'the saved flag comes from the status answer')
  assert.doesNotMatch(
    client,
    /status\?\.config\?\.webdavPassword(?!Set)/,
    'the status carries a saved flag, never the password itself',
  )
  assert.match(
    client,
    /placeholder: savedPassword \? t\('Saved; leave empty to keep it'\)/,
    'a saved password is announced in the placeholder, and an empty field keeps it',
  )
  assert.match(client, /t\('Clear the saved password'\)/, 'the reader can remove a saved password')
})

test('one save carries only the chosen backend keys, and never a password nobody typed', () => {
  const { backendOf, configPatch } = backendHelpers
  const git = configPatch({
    backend: 'git',
    repoUrl: 'git@example.com:me/dsh-config.git',
    branch: 'main',
    webdavUrl: 'https://dav.example.com/dsh',
    webdavUsername: 'me',
    webdavPassword: 'typed-in-the-other-form',
  })
  assert.equal(git.backend, 'git')
  assert.equal(git.repoUrl, 'git@example.com:me/dsh-config.git', 'the repository address is saved')
  assert.equal(git.branch, 'main', 'the branch still reaches the host')
  assert.ok(!('webdavUrl' in git), 'a git save never rewrites the stored WebDAV address')
  assert.ok(!('webdavUsername' in git), 'a git save leaves the WebDAV user name alone')
  assert.ok(!('webdavPassword' in git), 'a password typed in the WebDAV form is not sent while git is selected')

  const webdav = configPatch({
    backend: 'webdav',
    webdavUrl: 'https://dav.example.com/dsh',
    webdavUsername: 'me',
    branch: 'work',
    repoUrl: 'git@example.com:me/dsh-config.git',
  })
  assert.equal(webdav.backend, 'webdav')
  assert.equal(webdav.webdavUrl, 'https://dav.example.com/dsh', 'the base address is saved')
  assert.equal(webdav.webdavUsername, 'me', 'the user name is saved')
  assert.equal(webdav.branch, 'work', 'the branch still names the environment directory')
  assert.ok(!('repoUrl' in webdav), 'a WebDAV save never rewrites the stored repository address')
  assert.ok(!('webdavPassword' in webdav), 'an untouched password field never overwrites the saved password')
  assert.equal(
    configPatch({ backend: 'webdav', webdavPassword: '' }).webdavPassword,
    '',
    'an empty password is the explicit clear',
  )

  assert.equal(backendOf(undefined), 'git', 'a status without the field behaves like git')
  assert.equal(backendOf('webdav'), 'webdav')
  assert.equal(backendOf('ftp'), 'git', 'an unknown backend falls back to git instead of breaking the page')
})

test('switching the backend asks first while unuploaded work is waiting on this device', () => {
  const { hasUnuploaded } = backendHelpers
  assert.equal(hasUnuploaded({ dirty: true }), true, 'a dirty worktree counts as unuploaded work')
  assert.equal(hasUnuploaded({ pending: [{ file: 'package.json' }] }), true, 'pending changes count as unuploaded work')
  assert.equal(hasUnuploaded({ diff: [{ status: 'modified' }] }), true, 'a diff the page can see counts as unuploaded work')
  assert.equal(hasUnuploaded({ diff: [{ status: 'same' }] }), false, 'an unchanged worktree does not ask')
  assert.equal(hasUnuploaded(undefined), false, 'a page that has not loaded yet does not ask')

  assert.match(client, /if \(target === backend\) return/, 'picking the backend already in the draft does nothing')
  assert.match(
    client,
    /if \(hasUnuploaded\(status\)\) \{\n\s+setBackendCandidate\(target\)/,
    'the switch waits for a confirmation while work is waiting',
  )
  assert.match(
    client,
    /const confirmBackendSwitch = \(\) => \{[\s\S]{0,220}applyBackend\(target\)/,
    'confirming changes the draft and saves it',
  )
  assert.match(client, /t\('Switch the sync backend\?'\)/, 'the dialog names the decision')
  assert.match(
    client,
    /t\('Switching does not upload anything\. Changes that are still pending stay on this device until you upload them\.'\)/,
    'the dialog says the switch never uploads and the local work stays here',
  )
  assert.match(
    client,
    /format\(t\('Switch to \{backend\}'\), \{ backend: backendLabel\(backendCandidate\) \}\)/,
    'the confirming button names the backend it switches to',
  )
  assert.match(client, /t\('Keep the current backend'\)/, 'the reader can keep the backend they have')
  assert.match(
    client,
    /t\('Snapshots the other backend already stored on this device are left where they are\.'\)/,
    'the dialog says the other backend local snapshots are not deleted',
  )
  assert.match(client, /backendCandidate !== null/, 'the dialog renders only while a switch is pending')
  assert.match(
    client,
    /await post\('saveConfig', configPatch\(next\)\)/,
    'the confirmed switch saves the new draft immediately',
  )
})

test('the status card names the backend and its target, and drops the counters the backend cannot report', () => {
  assert.match(client, /status\?\.remoteTarget/, 'the target comes from the sanitised target the host reports')
  assert.match(client, /t\('Sync target'\)/, 'the status card labels the target')
  assert.match(
    client,
    /h\('span', \{ className: 'dsh-sync__chip' \}, backendLabel\(backend\)\)/,
    'the target row names the backend',
  )
  assert.match(
    client,
    /status\?\.config\?\.repoUrl \?\? config\.repoUrl/,
    'a host without the reported field falls back to the repository address',
  )
  assert.match(client, /const aheadBehind = capabilities\.aheadBehind !== false/, 'the page reads the reported capability')
  assert.match(
    client,
    /status\.remote && aheadBehind \?/,
    'ahead and behind are left out when the backend cannot report them',
  )
  assert.match(client, /t\('Configure a WebDAV address first\.'\)/, 'the empty-target hint speaks the chosen backend language')
  assert.match(client, /const configureHint = \(\) =>/, 'both empty-target hints come from one place')
})

test('the version card says its list is local when the backend keeps no remote history', () => {
  assert.match(client, /const remoteHistory = capabilities\.remoteHistory !== false/, 'the page reads the history capability')
  assert.match(client, /remoteHistory\n\s+\? null/, 'the note appears only when remote history is missing')
  assert.match(
    client,
    /t\('History comes from this device\\'s own sync records/,
    'the note says where the list comes from',
  )
  assert.match(client, /appears only after you check or download it/, 'the note says how another device version arrives')
})

test('the bundle description names both sync backends', () => {
  assert.match(localeEn.meta.description, /git repository/, 'the English description names the git repository')
  assert.match(localeEn.meta.description, /WebDAV/, 'the English description names WebDAV')
  assert.match(localeZh.meta.description, /git 仓库/, 'the Chinese description names the git repository')
  assert.match(localeZh.meta.description, /WebDAV/, 'the Chinese description names WebDAV')
})

test('a backend switch waits for the first status answer and reports itself as a success', () => {
  assert.match(client, /if \(status === null\) return/, 'a switch before the first status answer changes nothing')
  assert.match(
    client,
    /tone: 'ok', message: t\('Saved configuration\.'\)/,
    'a saved switch is shown as success, not as an error notice',
  )
  assert.match(
    client,
    /disabled: busy !== null \|\| status === null,/,
    'the backend selector and Save are disabled until the status is known',
  )
})
