/**
 * Line-level differences between two versions of a synced configuration file.
 *
 * Plain string helpers with no filesystem, no git and no DSH import: the engine
 * reads both sides and asks git for the hunks of a modified file, and everything
 * assembled here is the unified patch the page renders. The shape matches the
 * version diff the history already shows, so one renderer serves both.
 */

/** @typedef {'added' | 'modified' | 'deleted'} ChangeStatus */

/**
 * Whether a text can be shown as a line diff.
 *
 * A NUL byte means the file is not text: the hunks would be unreadable and the
 * synthesis below would be lossy, so the file is listed without a patch instead.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isBinaryText(text) {
  return typeof text === 'string' && text.includes('\u0000')
}

/**
 * The hunk body of a git patch, without git's own file header.
 *
 * A `diff --no-index` patch leads with `diff --git`, an index line and the two
 * file headers, and those carry the absolute paths git was handed. The page
 * wants the changed lines under the labels the change set itself names, so the
 * header is dropped and the hunks are kept as they are.
 *
 * @param {string} patch - the output of `git diff --no-index`.
 * @returns {string | undefined} `undefined` when the patch carries no hunk.
 */
export function hunkBody(patch) {
  const lines = String(patch ?? '').split('\n')
  const start = lines.findIndex((line) => line.startsWith('@@'))
  if (start === -1) return undefined
  return lines.slice(start).join('\n')
}

/**
 * Whether a git patch reports a binary pair instead of hunks.
 *
 * @param {string} patch
 * @returns {boolean}
 */
export function isBinaryPatch(patch) {
  return /^Binary files /m.test(String(patch ?? ''))
}

/**
 * The hunks that add or remove a whole file.
 *
 * A file present on one side only has no pair to compare, so the patch is
 * synthesized instead of asked of git: one hunk whose every line is added or
 * removed. An empty file carries no hunk at all, which is what git prints too.
 *
 * @param {string} text - the content of the side that has the file.
 * @param {ChangeStatus} status - `added` or `deleted`; anything else adds.
 * @returns {string}
 */
export function wholeFileHunks(text, status) {
  const { lines, finalNewline } = splitLines(text)
  if (lines.length === 0) return ''
  const removed = status === 'deleted'
  const header = removed ? `@@ -1,${lines.length} +0,0 @@` : `@@ -0,0 +1,${lines.length} @@`
  const body = lines.map((line) => (removed ? '-' : '+') + line)
  if (!finalNewline) body.push('\\ No newline at end of file')
  return [header, ...body].join('\n')
}

/**
 * Assemble one change set: one row per file, each carrying its own patch.
 *
 * Each file keeps its own block so the page can disclose one file's lines at a
 * time; a combined patch would make every disclosure carry every file. The caps
 * bound the answer twice, exactly as a version diff is bounded: a change above
 * `maxLines` added and removed lines, or patches longer than `maxChars` in
 * total, are reported as the file list alone. A person cannot read a diff that
 * large, and a lockfile rewrite would otherwise be materialised for nothing.
 *
 * @param {Array<{ file: string, status: ChangeStatus, binary?: boolean, hunks?: string }>} entries
 * @param {{ maxLines: number, maxChars: number }} caps
 * @returns {{ files: Array<{ path: string, status: ChangeStatus, additions: number, deletions: number, binary: boolean, patch: string }>, truncated: boolean }}
 */
export function assemblePatch(entries, caps) {
  const prepared = entries.map((entry) => {
    const binary = entry.binary === true
    const hunks = binary ? '' : trimTrailingNewline(entry.hunks)
    return { entry, binary, hunks, ...countHunks(hunks) }
  })
  const changed = prepared.reduce((total, item) => total + item.additions + item.deletions, 0)
  // A file with nothing to show (binary, or an added empty file) has no block at
  // all: the row then carries no disclosure, and its count says why.
  const blocks = prepared.map((item) => (item.binary || item.hunks.length === 0 ? '' : blockFor(item.entry, item.hunks)))
  const total = blocks.reduce((size, block) => size + block.length, 0)
  const truncated = changed > caps.maxLines || total > caps.maxChars
  const files = prepared.map((item, index) => ({
    path: item.entry.file,
    status: item.entry.status,
    additions: item.additions,
    deletions: item.deletions,
    binary: item.binary,
    patch: truncated ? '' : blocks[index],
  }))
  return { files, truncated }
}

/**
 * One file's block, in the form the page already colours.
 * @param {{ file: string, status: ChangeStatus }} entry
 * @param {string} hunks
 * @returns {string}
 */
function blockFor(entry, hunks) {
  const file = entry.file
  const lines = [`diff --git a/${file} b/${file}`]
  if (entry.status === 'added') lines.push('new file mode 100644')
  if (entry.status === 'deleted') lines.push('deleted file mode 100644')
  lines.push(entry.status === 'added' ? '--- /dev/null' : `--- a/${file}`)
  lines.push(entry.status === 'deleted' ? '+++ /dev/null' : `+++ b/${file}`)
  lines.push(hunks)
  return lines.join('\n')
}

/**
 * Added and removed lines of a hunk body.
 *
 * Only lines inside a hunk count: the `@@` header and the `\\ No newline`
 * marker are structure, and a header line never appears after the first hunk.
 * @param {string} hunks
 * @returns {{ additions: number, deletions: number }}
 */
function countHunks(hunks) {
  let additions = 0
  let deletions = 0
  let inside = false
  for (const line of String(hunks ?? '').split('\n')) {
    if (line.startsWith('@@')) {
      inside = true
      continue
    }
    if (!inside || line.startsWith('\\')) continue
    if (line.startsWith('+')) additions += 1
    else if (line.startsWith('-')) deletions += 1
  }
  return { additions, deletions }
}

/**
 * Split text into lines the way a patch counts them.
 * @param {string} text
 * @returns {{ lines: string[], finalNewline: boolean }}
 */
function splitLines(text) {
  const value = String(text ?? '')
  if (value.length === 0) return { lines: [], finalNewline: true }
  const finalNewline = value.endsWith('\n')
  const body = finalNewline ? value.slice(0, -1) : value
  return { lines: body.split('\n'), finalNewline }
}

/**
 * Drop the newline a git hunk body ends with, so blocks join without a blank line.
 * @param {string | undefined} hunks
 * @returns {string}
 */
function trimTrailingNewline(hunks) {
  const value = String(hunks ?? '')
  return value.endsWith('\n') ? value.slice(0, -1) : value
}
