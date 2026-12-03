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
  imagesOf,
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
