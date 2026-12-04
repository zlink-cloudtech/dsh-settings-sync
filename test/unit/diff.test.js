import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  assemblePatch,
  hunkBody,
  isBinaryPatch,
  isBinaryText,
  wholeFileHunks,
} from '../../lib/diff.js'

const CAPS = { maxLines: 2000, maxChars: 200_000 }

test('a git patch keeps only its hunks, so the labels come from the change set', () => {
  const patch = [
    'diff --git a/Users/me/profile/cordis.patch.yml b/Users/me/repo/profiles/web/cordis.patch.yml',
    'index 111..222 100644',
    '--- a/Users/me/profile/cordis.patch.yml',
    '+++ b/Users/me/repo/profiles/web/cordis.patch.yml',
    '@@ -1 +1 @@',
    '-[]',
    '+# profile patch',
    '',
  ].join('\n')
  assert.equal(hunkBody(patch), ['@@ -1 +1 @@', '-[]', '+# profile patch', ''].join('\n'))
  assert.equal(hunkBody('diff --git a/x b/x\nBinary files a/x and b/x differ\n'), undefined)
  assert.equal(hunkBody(''), undefined)
})

test('a binary pair is recognised without hunks', () => {
  assert.equal(isBinaryPatch('Binary files a/lock and b/lock differ\n'), true)
  assert.equal(isBinaryPatch('@@ -1 +1 @@\n-a\n+b\n'), false)
})

test('a text holding a NUL byte is treated as binary', () => {
  assert.equal(isBinaryText('a\u0000b'), true)
  assert.equal(isBinaryText('plain text\n'), false)
  assert.equal(isBinaryText(undefined), false)
})

test('an added file becomes one hunk of added lines', () => {
  assert.equal(wholeFileHunks('a\nb\n', 'added'), ['@@ -0,0 +1,2 @@', '+a', '+b'].join('\n'))
})

test('a deleted file becomes one hunk of removed lines', () => {
  assert.equal(wholeFileHunks('a\nb\n', 'deleted'), ['@@ -1,2 +0,0 @@', '-a', '-b'].join('\n'))
})

test('an empty file has no hunk to show', () => {
  assert.equal(wholeFileHunks('', 'added'), '')
})

test('a file without a trailing newline says so instead of inventing a line', () => {
  assert.equal(
    wholeFileHunks('a\nb', 'added'),
    ['@@ -0,0 +1,2 @@', '+a', '+b', '\\ No newline at end of file'].join('\n'),
  )
})

test('a modified file carries its own block under the name the change set uses', () => {
  const { files, truncated } = assemblePatch(
    [{ file: 'cordis.patch.yml', status: 'modified', hunks: '@@ -1 +1 @@\n-[]\n+[rows]' }],
    CAPS,
  )
  assert.equal(truncated, false)
  assert.deepEqual(files, [
    {
      path: 'cordis.patch.yml',
      status: 'modified',
      additions: 1,
      deletions: 1,
      binary: false,
      patch: [
        'diff --git a/cordis.patch.yml b/cordis.patch.yml',
        '--- a/cordis.patch.yml',
        '+++ b/cordis.patch.yml',
        '@@ -1 +1 @@',
        '-[]',
        '+[rows]',
      ].join('\n'),
    },
  ])
})

test('each file keeps only its own patch, so one disclosure never carries another file', () => {
  const { files } = assemblePatch(
    [
      { file: 'a.yml', status: 'added', hunks: wholeFileHunks('one\n', 'added') },
      { file: 'b.yml', status: 'added', hunks: wholeFileHunks('two\n', 'added') },
    ],
    CAPS,
  )
  assert.equal(files.length, 2)
  assert.match(files[0].patch, /^diff --git a\/a\.yml b\/a\.yml$/m)
  assert.doesNotMatch(files[0].patch, /b\.yml/)
  assert.match(files[1].patch, /^diff --git a\/b\.yml b\/b\.yml$/m)
  assert.doesNotMatch(files[1].patch, /a\.yml/)
})

test('an added and a deleted file name /dev/null on the side they lack', () => {
  const { files } = assemblePatch(
    [
      { file: 'pnpm-workspace.yaml', status: 'added', hunks: wholeFileHunks('packages:\n', 'added') },
      { file: 'pnpm-lock.yaml', status: 'deleted', hunks: wholeFileHunks('lockfileVersion: 9\n', 'deleted') },
    ],
    CAPS,
  )
  assert.deepEqual(files.map((file) => [file.path, file.status, file.additions, file.deletions]), [
    ['pnpm-workspace.yaml', 'added', 1, 0],
    ['pnpm-lock.yaml', 'deleted', 0, 1],
  ])
  assert.match(files[0].patch, /^new file mode 100644$/m)
  assert.match(files[0].patch, /^--- \/dev\/null$/m)
  assert.match(files[0].patch, /^\+\+\+ b\/pnpm-workspace\.yaml$/m)
  assert.match(files[1].patch, /^deleted file mode 100644$/m)
  assert.match(files[1].patch, /^\+\+\+ \/dev\/null$/m)
})

test('a binary file is listed without hunks or a patch', () => {
  const { files } = assemblePatch([{ file: 'package.json', status: 'modified', binary: true }], CAPS)
  assert.deepEqual(files, [
    { path: 'package.json', status: 'modified', additions: 0, deletions: 0, binary: true, patch: '' },
  ])
})

test('the count ignores hunk headers and the no-newline marker', () => {
  const { files } = assemblePatch(
    [
      {
        file: 'cordis.patch.yml',
        status: 'modified',
        hunks: ['@@ -1,3 +1,3 @@', '--- a whole line of content', '+++ another line', ' context', '\\ No newline at end of file'].join('\n'),
      },
    ],
    CAPS,
  )
  assert.equal(files[0].additions, 1)
  assert.equal(files[0].deletions, 1)
})

test('a change above the line cap keeps the file list and drops every patch', () => {
  const many = 'x\n'.repeat(2001)
  const { files, truncated } = assemblePatch(
    [{ file: 'pnpm-lock.yaml', status: 'added', hunks: wholeFileHunks(many, 'added') }],
    CAPS,
  )
  assert.equal(files[0].additions, 2001)
  assert.equal(files[0].patch, '', 'a file is listed without a patch when the change is too large')
  assert.equal(truncated, true)
})

test('patches longer than the character cap are dropped and reported as truncated', () => {
  const text = 'y'.repeat(60) + '\n'
  const { files, truncated } = assemblePatch(
    [{ file: 'paired.yaml', status: 'added', hunks: wholeFileHunks(text.repeat(40), 'added') }],
    { maxLines: 2000, maxChars: 500 },
  )
  assert.equal(truncated, true)
  assert.equal(files[0].patch, '', 'a part of a patch is not shown: the file list stands alone')
})
