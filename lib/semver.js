/**
 * Version and range matching for DSH plugin compatibility.
 *
 * DSH decides whether a plugin may load by checking its `engines.dsh` range,
 * or (when that is absent) every `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*`
 * peer range, against the running DSH version. It evaluates those ranges with
 * node-semver and `includePrerelease: true`, which is why prereleases such as
 * `0.2.3-alpha.3` participate in matching.
 *
 * This module implements the subset of node-semver that range language uses —
 * exact and partial versions, comparators, `||`, hyphen ranges, `^`, `~` and
 * `x` ranges — so the sync engine can make the same decision without adding a
 * runtime dependency or importing a DSH package.
 */

const VERSION = /^[v=]?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const PARTIAL = /^[v=]?(0|[1-9]\d*|x|X|\*)(?:\.(0|[1-9]\d*|x|X|\*))?(?:\.(0|[1-9]\d*|x|X|\*))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/**
 * Parse an exact semantic version.
 *
 * @param {unknown} value
 * @returns {{ major: number, minor: number, patch: number, prerelease: string[] } | undefined}
 */
export function parseVersion(value) {
  if (typeof value !== 'string') return undefined
  const match = VERSION.exec(value.trim())
  if (match === null) return undefined
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/**
 * Parse a full or partial version used inside a range.
 *
 * @param {string} value
 * @returns {{ major: number | null, minor: number | null, patch: number | null, prerelease: string[] } | undefined}
 */
function parsePartial(value) {
  const match = PARTIAL.exec(value.trim())
  if (match === null) return undefined
  const axis = (text) => (text === undefined || text === 'x' || text === 'X' || text === '*' ? null : Number(text))
  const major = axis(match[1])
  const minor = axis(match[2])
  const patch = axis(match[3])
  return {
    major,
    minor,
    patch,
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/**
 * Compare two parsed versions with semantic-version precedence.
 *
 * @param {{ major: number, minor: number, patch: number, prerelease: string[] }} left
 * @param {{ major: number, minor: number, patch: number, prerelease: string[] }} right
 * @returns {number} negative, zero, or positive
 */
export function compareVersions(left, right) {
  for (const field of ['major', 'minor', 'patch']) {
    if (left[field] !== right[field]) return left[field] < right[field] ? -1 : 1
  }
  return comparePrerelease(left.prerelease, right.prerelease)
}

/** @param {string[]} left @param {string[]} right */
function comparePrerelease(left, right) {
  // A release without a prerelease sorts above every prerelease of it.
  if (left.length === 0 || right.length === 0) {
    return left.length === right.length ? 0 : left.length === 0 ? 1 : -1
  }
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    if (a === b) continue
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) return Number(a) < Number(b) ? -1 : 1
    if (aNumeric) return -1
    if (bNumeric) return 1
    return a < b ? -1 : 1
  }
  return 0
}

/** @param {number} major @param {number} minor @param {number} patch @param {string[]} prerelease */
function versionOf(major, minor, patch, prerelease) {
  return { major, minor, patch, prerelease }
}

/** The lowest possible prerelease, used as an inclusive lower bound. */
const LOWEST = '0'

/** @param {number} major @param {number} minor @param {number} patch @param {boolean} includePrerelease */
function lower(major, minor, patch, includePrerelease) {
  return versionOf(major, minor, patch, includePrerelease ? [LOWEST] : [])
}

/** An exclusive upper bound that excludes every prerelease of the next version. */
function upper(major, minor, patch) {
  return versionOf(major, minor, patch, [LOWEST])
}

/**
 * @typedef {{ operator: string, version: { major: number, minor: number, patch: number, prerelease: string[] } }} Comparator
 */

/** @param {{ major: number | null, minor: number | null, patch: number | null, prerelease: string[] }} partial */
function needsPrerelease(partial) {
  return partial.prerelease.length > 0
}

/**
 * Expand a `^` token the way node-semver does with includePrerelease on.
 *
 * @param {ReturnType<typeof parsePartial>} partial
 * @returns {Comparator[]}
 */
function expandCaret(partial) {
  const { major, minor, patch, prerelease } = partial
  if (major === null) return []
  if (minor === null) {
    return [
      { operator: '>=', version: lower(major, 0, 0, true) },
      { operator: '<', version: upper(major + 1, 0, 0) },
    ]
  }
  if (patch === null) {
    return major === 0
      ? [
          { operator: '>=', version: lower(0, minor, 0, true) },
          { operator: '<', version: upper(0, minor + 1, 0) },
        ]
      : [
          { operator: '>=', version: lower(major, minor, 0, true) },
          { operator: '<', version: upper(major + 1, 0, 0) },
        ]
  }
  const first = {
    operator: '>=',
    version: versionOf(major, minor, patch, prerelease.length > 0 ? prerelease : []),
  }
  let last
  if (major === 0) {
    last = minor === 0 ? upper(0, 0, patch + 1) : upper(0, minor + 1, 0)
  } else {
    last = upper(major + 1, 0, 0)
  }
  return [first, { operator: '<', version: last }]
}

/**
 * Expand a `~` (or `~>`) token.
 *
 * @param {ReturnType<typeof parsePartial>} partial
 * @returns {Comparator[]}
 */
function expandTilde(partial) {
  const { major, minor, patch, prerelease } = partial
  if (major === null) return []
  if (minor === null) {
    return [
      { operator: '>=', version: lower(major, 0, 0, true) },
      { operator: '<', version: upper(major + 1, 0, 0) },
    ]
  }
  if (patch === null) {
    return [
      { operator: '>=', version: lower(major, minor, 0, true) },
      { operator: '<', version: upper(major, minor + 1, 0) },
    ]
  }
  return [
    { operator: '>=', version: versionOf(major, minor, patch, prerelease.length > 0 ? prerelease : []) },
    { operator: '<', version: upper(major, minor + 1, 0) },
  ]
}

/**
 * Expand an x-range or an operator applied to a (possibly partial) version.
 *
 * @param {string} operator
 * @param {ReturnType<typeof parsePartial>} partial
 * @returns {Comparator[]}
 */
function expandRange(operator, partial) {
  const { major, minor, patch, prerelease } = partial
  const xMajor = major === null
  const xMinor = xMajor || minor === null
  const xPatch = xMinor || patch === null
  let op = operator === '=' && xPatch ? '' : operator

  if (xMajor) {
    return op === '>' || op === '<' ? [{ operator: '<', version: lower(0, 0, 0, false) }] : []
  }
  if (op !== '' && xPatch) {
    // A partial version under an operator is a range, not an exact version.
    let nextMajor = major
    let nextMinor = xMinor ? 0 : minor
    let nextPatch = 0
    if (op === '>') {
      op = '>='
      if (xMinor) {
        nextMajor += 1
        nextMinor = 0
      } else {
        nextMinor += 1
      }
    } else if (op === '<=') {
      op = '<'
      if (xMinor) {
        nextMajor += 1
        nextMinor = 0
      } else {
        nextMinor += 1
      }
    }
    if (op === '<') return [{ operator: '<', version: upper(nextMajor, nextMinor, 0) }]
    return [{ operator: op, version: lower(nextMajor, nextMinor, nextPatch, true) }]
  }
  if (xMinor) {
    return [
      { operator: '>=', version: lower(major, 0, 0, true) },
      { operator: '<', version: upper(major + 1, 0, 0) },
    ]
  }
  if (xPatch) {
    return [
      { operator: '>=', version: lower(major, minor, 0, true) },
      { operator: '<', version: upper(major, minor + 1, 0) },
    ]
  }
  return [
    {
      operator: op,
      version: versionOf(major, minor, patch, needsPrerelease(partial) ? prerelease : []),
    },
  ]
}

/**
 * @param {string} token
 * @returns {Comparator[] | null} null for a token this matcher rejects.
 */
function expandToken(token) {
  const match = /^(<=|>=|<|>|=|~>|~|\^)?\s*(.*)$/.exec(token)
  if (match === null) return null
  const operator = match[1] ?? ''
  const text = match[2]
  if (text === '' || text === '*' || text === 'x' || text === 'X') {
    return operator === '>' || operator === '<' ? [{ operator: '<', version: lower(0, 0, 0, false) }] : []
  }
  const partial = parsePartial(text)
  if (partial === undefined) return null
  if (operator === '^') return expandCaret(partial)
  if (operator === '~' || operator === '~>') return expandTilde(partial)
  return expandRange(operator, partial)
}

/**
 * @param {string} text
 * @returns {Comparator[] | null}
 */
function expandComparatorSet(text) {
  // npm accepts whitespace between an operator and its version ("^ 1.2.3").
  // Joining it first keeps the token parser from reading the operator alone.
  const trimmed = text.trim().replace(/(<=|>=|~>|<|>|=|~|\^)\s+/g, '$1')
  if (trimmed === '') return []

  const hyphen = /^(.+?)\s+-\s+(.+)$/.exec(trimmed)
  if (hyphen !== null) {
    const from = parsePartial(hyphen[1].trim())
    const to = parsePartial(hyphen[2].trim())
    if (from === undefined || to === undefined) return null
    /** @type {Comparator[]} */
    const comparators = []
    if (from.major !== null) {
      if (from.minor === null) comparators.push({ operator: '>=', version: lower(from.major, 0, 0, true) })
      else if (from.patch === null) comparators.push({ operator: '>=', version: lower(from.major, from.minor, 0, true) })
      else {
        comparators.push({
          operator: '>=',
          version: versionOf(
            from.major,
            from.minor,
            from.patch,
            from.prerelease.length > 0 ? from.prerelease : [LOWEST],
          ),
        })
      }
    }
    if (to.major !== null) {
      if (to.minor === null) comparators.push({ operator: '<', version: upper(to.major + 1, 0, 0) })
      else if (to.patch === null) comparators.push({ operator: '<', version: upper(to.major, to.minor + 1, 0) })
      else if (to.prerelease.length > 0) {
        comparators.push({
          operator: '<=',
          version: versionOf(to.major, to.minor, to.patch, to.prerelease),
        })
      } else {
        comparators.push({ operator: '<', version: upper(to.major, to.minor, to.patch + 1) })
      }
    }
    return comparators
  }

  /** @type {Comparator[]} */
  const comparators = []
  for (const token of trimmed.split(/\s+/)) {
    const expanded = expandToken(token)
    if (expanded === null) return null
    comparators.push(...expanded)
  }
  return comparators
}

/**
 * Whether an exact version satisfies a range.
 *
 * The range language is the one DSH uses, including prereleases. An empty or
 * malformed range satisfies nothing, matching DSH's treatment of an empty
 * `engines.dsh` as a rejection.
 *
 * @param {unknown} version
 * @param {unknown} range
 * @returns {boolean}
 */
export function satisfies(version, range) {
  const parsed = parseVersion(version)
  if (parsed === undefined) return false
  if (typeof range !== 'string' || range.trim() === '') return false
  for (const alternative of range.split('||')) {
    const comparators = expandComparatorSet(alternative)
    if (comparators === null) continue
    if (comparators.every((comparator) => testComparator(parsed, comparator))) return true
  }
  return false
}

/**
 * @param {ReturnType<typeof parseVersion>} version
 * @param {Comparator} comparator
 */
function testComparator(version, comparator) {
  const comparison = compareVersions(version, comparator.version)
  switch (comparator.operator) {
    case '':
    case '=':
      return comparison === 0
    case '>':
      return comparison > 0
    case '>=':
      return comparison >= 0
    case '<':
      return comparison < 0
    case '<=':
      return comparison <= 0
    default:
      return false
  }
}
