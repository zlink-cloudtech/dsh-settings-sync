import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'

const source = await readFile(path.join(import.meta.dirname, '..', 'client.js'), 'utf8')

/** The stylesheet lives in a template literal; keep the assertions on that block. */
const css = source.slice(source.indexOf('const CSS = `'), source.indexOf('\n`\n\n    return {'))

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
