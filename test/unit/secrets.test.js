import assert from 'node:assert/strict'
import { test } from 'node:test'

import { scanSecrets } from '../../lib/secrets.js'

// Synthetic credential-shaped values, built from fragments so the fixture file
// itself does not read like a leaked key.
const openaiKey = `sk-${'a'.repeat(24)}`
const anthropicKey = `sk-ant-${'b'.repeat(24)}`
const githubToken = `ghp_${'c'.repeat(24)}`
const githubPat = `github_pat_${'d'.repeat(24)}`
const awsKey = `AKIA${'E'.repeat(16)}`
const slackToken = `xoxb-${'f'.repeat(12)}`
const jwt = `eyJ${'g'.repeat(12)}.eyJ${'h'.repeat(12)}.${'i'.repeat(12)}`
const bearer = `Bearer ${'j'.repeat(24)}`

test('secret scan flags literals but not credential references', () => {
  const patch = `- id: llm
  config:
    apiKeyEnv: MIDEA_API_KEY
    headers:
      Authorization: ${bearer}
    clientSecret: "fixture-value-not-a-credential"
`
  const findings = scanSecrets('profiles/web/cordis.patch.yml', patch)
  const kinds = findings.map((finding) => finding.kind)
  assert.ok(kinds.includes('bearer-literal'))
  assert.ok(kinds.includes('inline-credential'))
  assert.equal(findings.length, 2)
  assert.equal(findings.some((finding) => finding.preview.includes('MIDEA')), false)
})

test('secret scan ignores long non-secret values', () => {
  const content = `model: midea/volcengine-deepseek-v4.1-flash
baseURL: http://127.0.0.1:3425/v1
apiKeyEnv: DEEPSEEK_API_KEY
`
  assert.deepEqual(scanSecrets('x.yml', content), [])
})

test('secret scan recognises every supported credential shape', () => {
  const content = [
    `openai: ${openaiKey}`,
    `anthropic: ${anthropicKey}`,
    `github: ${githubToken}`,
    `pat: ${githubPat}`,
    `aws: ${awsKey}`,
    `slack: ${slackToken}`,
    'key: -----BEGIN OPENSSH PRIVATE KEY-----',
    `header: ${bearer}`,
    `jwt: ${jwt}`,
  ].join('\n')
  const kinds = new Set(scanSecrets('profiles/web/cordis.patch.yml', content).map((finding) => finding.kind))
  for (const kind of [
    'openai-key',
    'anthropic-key',
    'github-token',
    'github-pat',
    'aws-key',
    'slack-token',
    'private-key',
    'bearer-literal',
    'jwt',
  ]) {
    assert.ok(kinds.has(kind), `${kind} is reported`)
  }
})

test('secret scan reports the line number and masks the value', () => {
  const findings = scanSecrets('profiles/web/cordis.patch.yml', `header: true\nkey: ${openaiKey}\n`)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].line, 2)
  assert.match(findings[0].preview, /^sk-a…aaaa$/)
  assert.equal(findings[0].preview.includes(openaiKey), false, 'the full value never leaves the scanner')
})

test('secret scan accepts environment, interpolation, path, and URL references', () => {
  const content = [
    'apiKeyEnv: MIDEA_API_KEY',
    'token: \${VAULT_TOKEN}',
    'dbPassword: /run/secrets/database-password',
    'endpoint: https://example.invalid/v1/chat',
    `callback: https://user:${'q'.repeat(16)}@example.invalid/path`,
  ].join('\n')
  assert.deepEqual(scanSecrets('profiles/web/cordis.patch.yml', content), [])
})

test('secret scan accepts a YAML key that opens a nested block', () => {
  const content = `headers:
  token:
    env: MIDEA_API_KEY
  clientSecret:
    fromEnv: CLIENT_SECRET
`
  assert.deepEqual(scanSecrets('profiles/web/cordis.patch.yml', content), [])
})

test('secret scan ignores short inline values that cannot be a credential', () => {
  const content = `apiKey: "short"
dbPassword: abc123
token: none
`
  assert.deepEqual(scanSecrets('profiles/web/cordis.patch.yml', content), [])
})

test('secret scan reports several findings on one line without duplicates from references', () => {
  const content = `apiKey: "${bearer}"\n`
  const findings = scanSecrets('profiles/web/cordis.patch.yml', content)
  const kinds = findings.map((finding) => finding.kind).sort()
  assert.deepEqual(kinds, ['bearer-literal', 'inline-credential'])
})

test('secret scan of an empty file is clean', () => {
  assert.deepEqual(scanSecrets('profiles/web/cordis.patch.yml', ''), [])
})
