/**
 * Second line of defence behind the file allowlist.
 *
 * The allowlist already keeps credentials files out of the snapshot, but a
 * profile patch can still receive an inline secret by mistake (a pasted API
 * key, a token in a header row). A commit is refused when staged content
 * matches one of these shapes, so a careless edit cannot publish a credential
 * to a git remote.
 */

/** @type {ReadonlyArray<{ id: string, pattern: RegExp }>} */
export const SECRET_PATTERNS = Object.freeze([
  { id: 'openai-key', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'github-token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { id: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { id: 'aws-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'slack-token', pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'bearer-literal', pattern: /Bearer\s+[A-Za-z0-9._-]{20,}/ },
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
])

/**
 * Values that look like a credential field but hold a reference instead: an
 * environment variable name, a command substitution, or a path. These are the
 * shapes DSH configuration actually uses (`apiKeyEnv: MIDEA_API_KEY`).
 */
const REFERENCE_VALUE = /^(?:[A-Z][A-Z0-9_]{2,}|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\/.*|~\/.*|https?:\/\/[^\s]*)$/

const INLINE_CREDENTIAL = /(?:^|[\s,{])(?:"|')?([A-Za-z0-9_]*(?:api[_-]?key|secret|token|password|passwd|credential)[A-Za-z0-9_]*)(?:"|')?\s*[:=]\s*(?:"([^"]{8,})"|'([^']{8,})'|([^\s,}#]{8,}))/i

/**
 * Find credential-shaped content in one file.
 *
 * @param {string} path - file label reported to the user.
 * @param {string} content - full text content.
 * @returns {Array<{ path: string, line: number, kind: string, preview: string }>}
 */
export function scanSecrets(path, content) {
  const findings = []
  const lines = content.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    for (const { id, pattern } of SECRET_PATTERNS) {
      const match = pattern.exec(line)
      if (match) {
        findings.push({ path, line: index + 1, kind: id, preview: mask(match[0]) })
      }
    }
    const inline = INLINE_CREDENTIAL.exec(line)
    if (inline) {
      const value = inline[2] ?? inline[3] ?? inline[4] ?? ''
      if (value.length >= 8 && !REFERENCE_VALUE.test(value) && !looksLikeYamlKey(value)) {
        findings.push({ path, line: index + 1, kind: 'inline-credential', preview: mask(value) })
      }
    }
  }
  return findings
}

/**
 * A YAML value can be the start of a nested mapping (`token:` with children)
 * rather than a scalar secret; those carry no `{`/quote and end with `:`.
 *
 * @param {string} value
 * @returns {boolean}
 */
function looksLikeYamlKey(value) {
  return value.endsWith(':')
}

/**
 * @param {string} value
 * @returns {string}
 */
function mask(value) {
  const trimmed = value.trim()
  if (trimmed.length <= 8) return '********'
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`
}
