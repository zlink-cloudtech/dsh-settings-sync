/**
 * File-semantics merges used when the local profile and the repository diverge.
 *
 * Git alone cannot merge the files this plugin syncs: `cordis.patch.yml` is a
 * list of id-addressed rows where a line merge produces either a duplicate
 * section or a conflict marker, and `pnpm-lock.yaml` is generated output. Each
 * kind therefore gets its own rule, and anything unknown reports a conflict
 * instead of guessing.
 */

/**
 * @typedef {{ content: string, conflicts: string[], notes: string[] }} MergeResult
 */

/**
 * Merge one file by its kind.
 *
 * @param {string} path - repository-relative path, used to pick the rule.
 * @param {string | undefined} base - common ancestor content.
 * @param {string} ours - local content.
 * @param {string} theirs - incoming content.
 * @returns {MergeResult}
 */
export function mergeByKind(path, base, ours, theirs) {
  if (ours === theirs) return { content: ours, conflicts: [], notes: [] }
  if (base !== undefined && ours === base) return { content: theirs, conflicts: [], notes: [] }
  if (base !== undefined && theirs === base) return { content: ours, conflicts: [], notes: [] }

  const name = path.split('/').pop() ?? path
  if (name === 'package.json') return mergePackageJson(path, base, ours, theirs)
  if (name === 'pnpm-lock.yaml' || name === 'pnpm-lock.yml') {
    // Generated output: whichever side arrives, `pnpm install` re-derives it.
    return {
      content: theirs,
      conflicts: [],
      notes: [`${path}: lockfile taken from the repository and left to pnpm install to regenerate`],
    }
  }
  if (name.endsWith('.yml') || name.endsWith('.yaml')) return mergeIdBlocks(path, base, ours, theirs)
  return {
    content: ours,
    conflicts: [`${path}: no merge rule for this file; kept the local copy`],
    notes: [],
  }
}

/**
 * Merge `package.json` structurally: dependency maps union, the bundle list
 * keeps local order with remote-only bundles appended, and every other key
 * keeps the local value unless only the remote changed it.
 *
 * @param {string} path
 * @param {string | undefined} base
 * @param {string} ours
 * @param {string} theirs
 * @returns {MergeResult}
 */
export function mergePackageJson(path, base, ours, theirs) {
  const conflicts = []
  const notes = []
  let local
  let remote
  let ancestor = {}
  try {
    local = JSON.parse(ours)
    remote = JSON.parse(theirs)
    if (base !== undefined) ancestor = JSON.parse(base)
  } catch (error) {
    return {
      content: ours,
      conflicts: [`${path}: ${error.message}; kept the local copy`],
      notes: [],
    }
  }

  const merged = { ...local }
  // Plain fields: take the remote value only when the local side did not move away from base.
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (key === 'dependencies' || key === 'devDependencies' || key === 'dsh') continue
    const localValue = local[key]
    const remoteValue = remote[key]
    if (jsonEqual(localValue, remoteValue)) continue
    if (jsonEqual(localValue, ancestor[key])) merged[key] = remoteValue
    else if (!jsonEqual(remoteValue, ancestor[key])) {
      conflicts.push(`${path}: "${key}" differs on both sides; kept the local value`)
    }
  }

  for (const field of ['dependencies', 'devDependencies']) {
    const localMap = local[field] ?? {}
    const remoteMap = remote[field] ?? {}
    const baseMap = ancestor[field] ?? {}
    const union = {}
    for (const key of new Set([...Object.keys(localMap), ...Object.keys(remoteMap)])) {
      const localValue = localMap[key]
      const remoteValue = remoteMap[key]
      if (localValue === undefined) {
        union[key] = remoteValue
        notes.push(`${path}: added ${field}.${key}@${remoteValue}`)
        continue
      }
      if (remoteValue === undefined || localValue === remoteValue) {
        union[key] = localValue
        continue
      }
      if (localValue === baseMap[key]) {
        union[key] = remoteValue
        notes.push(`${path}: took ${field}.${key}@${remoteValue}`)
      } else {
        union[key] = localValue
        conflicts.push(`${path}: ${field}.${key} is ${localValue} locally and ${remoteValue} remotely; kept ${localValue}`)
      }
    }
    if (Object.keys(union).length > 0) merged[field] = union
    else delete merged[field]
  }

  const localBundles = local.dsh?.profile?.bundles ?? []
  const remoteBundles = remote.dsh?.profile?.bundles ?? []
  const bundles = [...localBundles]
  for (const bundle of remoteBundles) {
    if (!bundles.includes(bundle)) {
      bundles.push(bundle)
      notes.push(`${path}: added bundle ${bundle}`)
    }
  }
  merged.dsh = { ...(remote.dsh ?? {}), ...(local.dsh ?? {}) }
  if (bundles.length > 0) {
    merged.dsh.profile = { ...(merged.dsh.profile ?? {}), bundles }
  }

  return { content: `${JSON.stringify(merged, null, 2)}\n`, conflicts, notes }
}

/**
 * Merge a loader patch list entry by entry, keyed by each row's `id`.
 *
 * A row is one top-level `- ` item; comment lines above it travel with it, so a
 * comment a user wrote for an entry never separates from that entry. Rows are
 * matched across the three versions by id, which is what the Loader itself uses
 * to address them, so two devices editing different entries merge cleanly.
 *
 * @param {string} path
 * @param {string | undefined} base
 * @param {string} ours
 * @param {string} theirs
 * @returns {MergeResult}
 */
export function mergeIdBlocks(path, base, ours, theirs) {
  const local = parseBlocks(ours)
  const remote = parseBlocks(theirs)
  const ancestor = base === undefined ? { preamble: '', rows: [] } : parseBlocks(base)
  const conflicts = []
  const notes = []

  const baseRows = indexRows(ancestor.rows)
  const localRows = indexRows(local.rows)
  const remoteRows = indexRows(remote.rows)

  // `indexRows` disambiguates a repeated id with a `#n` suffix; ordering by the
  // raw row keys would collapse those suffixes and silently drop duplicates.
  const orderedKeys = [
    ...baseRows.keys(),
    ...localRows.keys().filter((key) => !baseRows.has(key)),
    ...remoteRows.keys().filter((key) => !baseRows.has(key)),
  ]
  const seen = new Set()
  const mergedRows = []
  for (const key of orderedKeys) {
    if (seen.has(key)) continue
    seen.add(key)
    const baseRow = baseRows.get(key)
    const localRow = localRows.get(key)
    const remoteRow = remoteRows.get(key)

    if (localRow && remoteRow) {
      if (localRow.text === remoteRow.text) mergedRows.push(localRow)
      else if (baseRow && localRow.text === baseRow.text) {
        mergedRows.push(remoteRow)
        notes.push(`${path}: took the remote row ${describeKey(key)}`)
      } else if (baseRow && remoteRow.text === baseRow.text) mergedRows.push(localRow)
      else {
        mergedRows.push(localRow)
        conflicts.push(`${path}: row ${describeKey(key)} changed on both sides; kept the local version`)
      }
      continue
    }
    if (localRow) mergedRows.push(localRow)
    else if (remoteRow) {
      mergedRows.push(remoteRow)
      notes.push(`${path}: added the remote row ${describeKey(key)}`)
    }
  }

  const preamble = local.preamble || remote.preamble || ''
  const body = mergedRows.map((row) => row.text).join('\n')
  const content = `${preamble}${body}${body.endsWith('\n') || body === '' ? '' : '\n'}`
  return { content, conflicts, notes }
}

/**
 * @param {string} key
 * @returns {string}
 */
function describeKey(key) {
  return key.startsWith('id:') ? `"${key.slice(3)}"` : key
}

/**
 * Split a patch file into a preamble and top-level `- ` rows, carrying each
 * row's directly preceding comment lines.
 *
 * @param {string} text
 * @returns {{ preamble: string, rows: Array<{ key: string, text: string }> }}
 */
export function parseBlocks(text) {
  const lines = text.split('\n')
  const preambleLines = []
  const rows = []
  let pending = []
  let current = null
  let started = false

  const flush = () => {
    if (!current) return
    // Trailing blank lines separate rows; they are not part of a row's identity.
    while (current.lines.length > 0 && /^\s*$/.test(current.lines[current.lines.length - 1])) {
      current.lines.pop()
    }
    current.text = current.lines.join('\n')
    rows.push(current)
    current = null
  }

  for (const line of lines) {
    if (/^-(\s|$)/.test(line)) {
      flush()
      started = true
      current = { lines: [...pending, line], key: '', text: '' }
      pending = []
      continue
    }
    if (current) {
      if (/^\s*$/.test(line) || /^\s/.test(line)) current.lines.push(line)
      else {
        // A non-indented, non-blank line ends the row body (a trailing comment).
        flush()
        pending.push(line)
      }
      continue
    }
    // Before the first row the text is the file header; after one it labels the next row.
    if (!started) preambleLines.push(line)
    else if (/^\s*#/.test(line) || /^\s*$/.test(line)) pending.push(line)
    else preambleLines.push(line)
  }
  flush()

  for (const row of rows) {
    const id = /(?:^|\n)\s*-\s*id:\s*['"]?([^\s'"#]+)/.exec(row.text)
    row.key = id ? `id:${id[1]}` : `anon:${hashText(row.text.replace(/\s+/g, ' ').trim())}`
  }

  const preamble = `${preambleLines.join('\n').replace(/\n+$/, '')}\n`
  return { preamble: preambleLines.some((line) => line.trim()) ? preamble : '', rows }
}

/**
 * @param {Array<{ key: string, text: string }>} rows
 * @returns {Map<string, { key: string, text: string }>}
 */
function indexRows(rows) {
  const map = new Map()
  const duplicates = new Map()
  for (const row of rows) {
    const count = (duplicates.get(row.key) ?? 0) + 1
    duplicates.set(row.key, count)
    map.set(count === 1 ? row.key : `${row.key}#${count}`, row)
  }
  return map
}

/**
 * @param {string} text
 * @returns {string}
 */
function hashText(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
function jsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}
