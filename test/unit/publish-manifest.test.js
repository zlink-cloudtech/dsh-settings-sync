import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

import { imagesOf } from '../../scripts/docs-check.js'

const packageRoot = path.resolve(import.meta.dirname, '..', '..')
const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'))

// npm and pnpm always pack these files, whatever the `files` whitelist says.
const ALWAYS_PACKED = new Set(['package.json', 'readme.md', 'license'])

const escapeRegExp = (text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')

/** Whether one `files` entry, which may name a directory or end in `*`, covers a package-relative path. */
function covers(entry, file) {
  const pattern = entry
    .replace(/^\.\//, '')
    .replace(/\/$/, '')
    .split('/')
    .map((part) => part.split('*').map(escapeRegExp).join('[^/]*'))
    .join('/')
  return new RegExp(`^${pattern}(?:/|$)`).test(file)
}

/** Whether the published tarball carries a package-relative path. */
function ships(file) {
  if (ALWAYS_PACKED.has(file.toLowerCase())) return true
  return manifest.files.some((entry) => covers(entry, file))
}

test('the manifest can be published: it is not private and names its licence', () => {
  assert.equal('private' in manifest, false, 'a private package never reaches the registry')
  assert.equal(manifest.name, '@zlink-cloudtech/dsh-settings-sync', 'the install spec is the package name')
  assert.equal(manifest.publishConfig.access, 'public', 'a scoped package publishes publicly on purpose')
  assert.equal(manifest.license, 'MIT')
  assert.match(manifest.description, /\S/, 'the registry listing needs a description')
})

test('the manifest requires the host release that admits routes by default', () => {
  assert.equal(
    manifest.engines.dsh,
    '>=0.2.3-0',
    'DSH 0.2.3 made route admission required by default, and the range includes its prereleases',
  )
})

test('the manifest points npm at the repository the README links to', () => {
  assert.equal(manifest.repository.type, 'git')
  assert.equal(manifest.repository.url, 'git+https://github.com/zlink-cloudtech/dsh-settings-sync.git')
  assert.equal(manifest.homepage, 'https://github.com/zlink-cloudtech/dsh-settings-sync#readme')
  assert.equal(manifest.bugs, 'https://github.com/zlink-cloudtech/dsh-settings-sync/issues')
})

test('every export resolves to a file the published tarball carries', async () => {
  for (const [subpath, target] of Object.entries(manifest.exports)) {
    assert.equal(typeof target, 'string', `${subpath} maps to a single path`)
    const file = target.replace(/^\.\//, '')
    if (file.includes('*')) {
      const directory = path.posix.dirname(file)
      const names = await readdir(path.join(packageRoot, directory))
      assert.ok(names.length > 0, `${subpath} matches at least one resource`)
      for (const name of names) assert.ok(ships(`${directory}/${name}`), `${directory}/${name} is in files`)
      continue
    }
    assert.ok(ships(file), `${subpath} -> ${file} is in files`)
    const bytes = await readFile(path.join(packageRoot, file))
    assert.ok(bytes.length > 0, `${file} is not empty`)
  }
})

test('every runtime module is published', async () => {
  const modules = [
    'index.js',
    'client.js',
    ...(await readdir(path.join(packageRoot, 'lib'))).filter((name) => name.endsWith('.js')).map((name) => `lib/${name}`),
  ]
  for (const file of modules) assert.ok(ships(file), `${file} ships in the tarball`)
})

test('the bundle layer, its locales, and the bilingual manuals are published', async () => {
  assert.ok(ships(manifest.dsh.bundle.patch.replace(/^\.\//, '')), 'the patch the bundle installs is in files')
  assert.ok(ships('icon.svg'), 'the icon the plugin list renders is in files')

  const patch = await readFile(path.join(packageRoot, manifest.dsh.bundle.patch), 'utf8')
  assert.match(
    patch,
    new RegExp(`name:\\s*'?${escapeRegExp(manifest.name)}'?`),
    'the patch resolves the published package name',
  )

  for (const locale of await readdir(path.join(packageRoot, 'locale'))) {
    assert.ok(ships(`locale/${locale}`), `locale/${locale} is in files`)
    const text = JSON.parse(await readFile(path.join(packageRoot, 'locale', locale), 'utf8'))
    assert.ok(text.meta.title, `${locale} carries the plugin title`)
    assert.ok(ships(text.meta.detail), `${text.meta.detail} is in files`)
  }
})

test('both language manuals ship and carry text', async () => {
  for (const file of ['README.md', 'README-zh.md']) {
    assert.ok(ships(file), `${file} ships in the tarball`)
    const text = await readFile(path.join(packageRoot, file), 'utf8')
    assert.ok(text.trim().length > 0, `${file} is not empty`)
  }
})

test('every image the manuals embed ships in the tarball', async () => {
  for (const file of ['README.md', 'README-zh.md']) {
    const text = await readFile(path.join(packageRoot, file), 'utf8')
    for (const image of imagesOf(text)) {
      const target = image.target.replace(/^<|>$/g, '')
      if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(target) || target.startsWith('//')) continue
      assert.ok(ships(target), `${file} embeds ${target}, so the package must carry it`)
    }
  }
})

test('the notes archive never ships in the tarball', () => {
  assert.equal(
    ships('.agents/notes/feat/2026-12-05/2026-12-05-prd-sample-feature.md'),
    false,
    'notes record how a change was decided, not what the plugin runs',
  )
})

test('the client half registers under the published package name', async () => {
  const client = await readFile(path.join(packageRoot, 'client.js'), 'utf8')
  const declared = /__ModuleLoader__\.load\(\{\s*id:\s*'([^']+)'/.exec(client)?.[1]
  assert.equal(declared, manifest.name, 'the module loader looks the bundle up by its package name')
})

test('publishing runs the checks that keep a broken bundle off the registry', () => {
  assert.equal(manifest.scripts.prepublishOnly, 'pnpm check', 'pnpm publish refuses to upload a failing tree')
  assert.equal(manifest.scripts['publish:dry'], 'pnpm publish --dry-run', 'the tarball can be inspected before upload')
})
