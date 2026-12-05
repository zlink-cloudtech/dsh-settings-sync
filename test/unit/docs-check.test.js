import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import {
  anchorsOf,
  checkImages,
  checkLinks,
  checkLocales,
  checkManuals,
  checkNotes,
  imagesOf,
  listNotes,
  run,
  slugify,
} from '../../scripts/docs-check.js'
import { cleanupRoot, makeRoot } from '../support/paths.js'

const repo = path.join(import.meta.dirname, '..', '..')

/**
 * Write one documentation file below an owned temporary root.
 * @param {string} root
 * @param {string} name
 * @param {string} content
 */
async function write(root, name, content) {
  const file = path.join(root, name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content, 'utf8')
}

/**
 * Run the checker as a command, the way `pnpm docs:check` does.
 * @param {string[]} args
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string }>}
 */
function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(repo, 'scripts', 'docs-check.js'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}


/**
 * A note body carrying the header table every note opens with.
 * @param {string} requirement the 需求 row
 * @returns {string}
 */
function noteBody(requirement) {
  return [
    '# 样例需求 · 2026-12-05',
    '',
    '| 项 | 内容 |',
    '| --- | --- |',
    '| 状态 | 计划（未实施） |',
    '| 日期 | 2026-12-05 |',
    `| 需求 | ${requirement} |`,
    '| 范围 | 只写笔记 |',
    '| 不做 | 不改代码 |',
    '',
    '正文。',
    '',
  ].join('\n')
}
test('heading anchors follow the slugs GitHub generates', () => {
  assert.equal(slugify('How sync works'), 'how-sync-works')
  assert.equal(slugify('What it never syncs on its own'), 'what-it-never-syncs-on-its-own')
  assert.equal(slugify('测试（强制）'), '测试强制')
  assert.equal(slugify('端测（E2E）'), '端测e2e')
  assert.equal(slugify('Install `pnpm`'), 'install-pnpm')
})

test('a repeated heading gets a numbered anchor and explicit anchors count too', () => {
  const anchors = anchorsOf('# Same\n\n## Same\n\n<a id="pinned"></a>\n')
  assert.deepEqual([...anchors].sort(), ['pinned', 'same', 'same-1'])
})

test('a relative link resolves against its document', async (t) => {
  const root = await makeRoot('docs-links')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Manual\n\n## Install\n\nSee [notes](NOTES.md#detail), [install](#install), and [web](https://example.com).\n')
  await write(root, 'NOTES.md', '# Notes\n\n## Detail\n')
  assert.deepEqual(await checkLinks({ root, documents: ['README.md'] }), [])
})

test('a missing file or section is reported with its line', async (t) => {
  const root = await makeRoot('docs-broken-links')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Manual\n\n[gone](MISSING.md)\n[wrong](NOTES.md#missing)\n[empty](#)\n')
  await write(root, 'NOTES.md', '# Notes\n')
  const errors = await checkLinks({ root, documents: ['README.md'] })
  assert.deepEqual(errors.map((error) => error.message), [
    'MISSING.md names a file that does not exist',
    'NOTES.md#missing names a section that does not exist',
    '# has an empty anchor',
  ])
  assert.deepEqual(errors.map((error) => error.line), [3, 4, 5])
})

test('both manuals must share the same section levels and code blocks', async (t) => {
  const root = await makeRoot('docs-manuals')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Title\n\n## One\n\n```sh\npnpm check\n```\n\n### Nested\n')
  await write(root, 'README-zh.md', '# 标题\n\n## 一\n\n```sh\npnpm check\n```\n\n### 嵌套\n')
  assert.deepEqual(await checkManuals({ root }), [])

  await write(root, 'README-zh.md', '# 标题\n\n## 一\n\n```sh\npnpm test\n```\n\n### 嵌套\n')
  const changed = await checkManuals({ root })
  assert.match(changed.map((error) => error.message).join('\n'), /code block 1 differs from README\.md/)

  await write(root, 'README-zh.md', '# 标题\n\n## 一\n\n## 二\n\n```sh\npnpm check\n```\n')
  const reshaped = await checkManuals({ root })
  assert.match(reshaped.map((error) => error.message).join('\n'), /section structure differs from README\.md/)
})

test('an embedded image is found and must exist inside the repository', async (t) => {
  const root = await makeRoot('docs-images')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Manual\n\n![shot](docs/shot.png)\n![gone](docs/missing.png)\n![out](../../outside.png)\n![web](https://example.com/a.png)\n')
  await write(root, 'docs/shot.png', 'png')

  assert.deepEqual(imagesOf('# Manual\n\n![shot](docs/shot.png)').map((image) => image.target), ['docs/shot.png'])
  const errors = await checkImages({ root, documents: ['README.md'] })
  assert.deepEqual(errors.map((error) => error.message), [
    'docs/missing.png names an image that does not exist',
    '../../outside.png leaves the repository',
  ])
  assert.deepEqual(errors.map((error) => error.line), [4, 5])
})

test('every locale points at a manual that exists', async (t) => {
  const root = await makeRoot('docs-locales')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Manual\n')
  await write(root, 'README-zh.md', '# 手册\n')
  await write(root, 'locale/en.json', '{"meta":{"detail":"README.md"}}\n')
  await write(root, 'locale/zh.json', '{"meta":{"detail":"README-zh.md"}}\n')
  assert.deepEqual(await checkLocales({ root }), [])

  await write(root, 'locale/zh.json', '{"meta":{"detail":"README-missing.md"}}\n')
  const errors = await checkLocales({ root })
  assert.match(errors.map((error) => error.message).join('\n'), /README-missing\.md, named by meta\.detail, does not exist/)
})

test('a note archive that matches the shape and cross links passes', async (t) => {
  const root = await makeRoot('notes-ok')
  t.after(() => cleanupRoot(root))
  const prd = '2026-12-05-prd-sample-feature.md'
  const plan = '2026-12-05-plan-sample-feature.md'
  await write(root, `.agents/notes/feat/2026-12-05/${prd}`, `${noteBody('见本文件')}设计与实施见 [plan](./${plan})。\n`)
  await write(root, `.agents/notes/feat/2026-12-05/${plan}`, noteBody(`[prd](./${prd})`))
  assert.deepEqual(await listNotes({ root }), [
    `.agents/notes/feat/2026-12-05/${plan}`,
    `.agents/notes/feat/2026-12-05/${prd}`,
  ])
  assert.deepEqual(await checkNotes({ root }), [])
})

test('a note whose file name date differs from its directory is reported', async (t) => {
  const root = await makeRoot('notes-date')
  t.after(() => cleanupRoot(root))
  await write(root, '.agents/notes/feat/2026-12-04/2026-12-05-plan-sample-feature.md', noteBody('无独立 PRD：只写笔记'))
  const errors = await checkNotes({ root })
  assert.deepEqual(errors.map((error) => error.message), [
    'the date in the file name is 2026-12-05, but its directory is 2026-12-04',
  ])
})

test('a note outside the branch types or the archive shape is reported', async (t) => {
  const root = await makeRoot('notes-shape')
  t.after(() => cleanupRoot(root))
  await write(root, '.agents/notes/chores/2026-12-05/2026-12-05-plan-sample-feature.md', noteBody('无独立 PRD：只写笔记'))
  await write(root, '.agents/notes/feat/2026-13-45/2026-13-45-plan-other-feature.md', noteBody('无独立 PRD：只写笔记'))
  await write(root, '.agents/notes/feat/plan-flat-file.md', noteBody('无独立 PRD：只写笔记'))
  const messages = (await checkNotes({ root })).map((error) => error.message).join('\n')
  assert.match(messages, /chores is not a note type/)
  assert.match(messages, /2026-13-45 is not a real YYYY-MM-DD start date/)
  assert.match(messages, /a note lives at \.agents\/notes\/<type>\/<YYYY-MM-DD>\/<file>/)
})

test('a note with a malformed kind or slug is reported', async (t) => {
  const root = await makeRoot('notes-names')
  t.after(() => cleanupRoot(root))
  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-notes-sample-feature.md', noteBody('无独立 PRD：只写笔记'))
  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-plan-one-two-three-four-five-six.md', noteBody('无独立 PRD：只写笔记'))
  const messages = (await checkNotes({ root })).map((error) => error.message).join('\n')
  assert.match(messages, /a note is named <YYYY-MM-DD>-<prd\|plan>-<slug>\.md/)
  assert.match(messages, /the slug one-two-three-four-five-six is not 2-5 lowercase words joined by dashes/)
})

test('a note missing a header row or a level-1 heading is reported', async (t) => {
  const root = await makeRoot('notes-header')
  t.after(() => cleanupRoot(root))
  const body = noteBody('无独立 PRD：只写笔记').replace('| 范围 | 只写笔记 |\n', '')
  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-plan-sample-feature.md', body)
  const messages = (await checkNotes({ root })).map((error) => error.message)
  assert.deepEqual(messages, ['the header table carries a 范围 row'])

  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-plan-sample-feature.md', noteBody('无独立 PRD：只写笔记').replace('# 样例需求 · 2026-12-05\n', ''))
  assert.deepEqual((await checkNotes({ root })).map((error) => error.message), ['a note opens with a level-1 heading'])
})

test('a PRD and its plan must link each other', async (t) => {
  const root = await makeRoot('notes-pairs')
  t.after(() => cleanupRoot(root))
  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-prd-sample-feature.md', noteBody('见本文件'))
  await write(root, '.agents/notes/feat/2026-12-05/2026-12-05-plan-sample-feature.md', noteBody('见本文件'))
  const messages = (await checkNotes({ root })).map((error) => error.message).join('\n')
  assert.match(messages, /a PRD links its plan \.\/2026-12-05-plan-sample-feature\.md/)
  assert.match(messages, /a plan links its PRD \.\/2026-12-05-prd-sample-feature\.md/)
})

test('a plan without a PRD says so in its 需求 row', async (t) => {
  const root = await makeRoot('notes-solo-plan')
  t.after(() => cleanupRoot(root))
  await write(root, '.agents/notes/build/2026-12-05/2026-12-05-plan-sample-build.md', noteBody('只改构建脚本'))
  assert.deepEqual((await checkNotes({ root })).map((error) => error.message), [
    'a plan without a PRD says so in its 需求 row',
  ])

  await write(root, '.agents/notes/build/2026-12-05/2026-12-05-plan-sample-build.md', noteBody('无独立 PRD：只改构建脚本，运行时行为不变'))
  assert.deepEqual(await checkNotes({ root }), [])
})

test('a repository without a note archive checks clean', async (t) => {
  const root = await makeRoot('notes-absent')
  t.after(() => cleanupRoot(root))
  assert.deepEqual(await listNotes({ root }), [])
  assert.deepEqual(await checkNotes({ root }), [])
})

test('a note is checked for links like any other document', async (t) => {
  const root = await makeRoot('notes-links')
  t.after(() => cleanupRoot(root))
  await write(
    root,
    '.agents/notes/feat/2026-12-05/2026-12-05-plan-sample-feature.md',
    `${noteBody('无独立 PRD：只写笔记')}另见 [plan](./2026-12-05-plan-other-feature.md)。\n`,
  )
  const errors = await checkLinks({ root })
  const broken = errors.filter((error) => error.message.includes('2026-12-05-plan-other-feature.md'))
  assert.deepEqual(broken.map((error) => error.message), [
    './2026-12-05-plan-other-feature.md names a file that does not exist',
  ])
})
test('the repository documents agree with each other', async () => {
  const { errors } = await run({ root: repo })
  const report = errors.map((error) => `${error.file}:${error.line}: ${error.message}`).join('\n')
  assert.deepEqual(errors, [], report)
})

test('the command fails with a message that names the broken reference', async (t) => {
  const root = await makeRoot('docs-cli')
  t.after(() => cleanupRoot(root))
  await write(root, 'README.md', '# Manual\n\n[wrong](README-zh.md#missing)\n')
  await write(root, 'README-zh.md', '# 手册\n')
  await write(root, 'locale/en.json', '{"meta":{"detail":"README.md"}}\n')
  await write(root, 'locale/zh.json', '{"meta":{"detail":"README-zh.md"}}\n')
  const result = await runCli([root])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /README\.md:3: README-zh\.md#missing names a section that does not exist/)
})
