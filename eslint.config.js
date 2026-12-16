/**
 * Lint rules for the bundle, its tests, and its release scripts.
 *
 * The repository has no build step and no runtime dependencies, so linting is
 * the only static gate besides `node --test`: this config keeps the rules
 * close to `recommended` and only names the globals the code really uses.
 */
import js from '@eslint/js'

/**
 * Globals the Node-side files use (Node >= 22 exposes `fetch`, `crypto`, and
 * the abort primitives natively). New globals are added here on purpose so a
 * typo cannot hide behind a broad environment preset.
 */
const NODE_GLOBALS = {
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  clearInterval: 'readonly',
  clearTimeout: 'readonly',
  console: 'readonly',
  crypto: 'readonly',
  fetch: 'readonly',
  performance: 'readonly',
  process: 'readonly',
  setInterval: 'readonly',
  setTimeout: 'readonly',
  structuredClone: 'readonly',
}

export default [
  // A dev instance created under the repository (see the global AGENTS.md)
  // holds throwaway scripts and a whole DSH home; neither is repository code.
  { ignores: ['node_modules/**', '.dsh-dev-*/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: NODE_GLOBALS },
    rules: {
      // The code deliberately swallows errors that only decide a fallback path.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // `_` marks a binding that is intentionally unused (for example a match
      // argument in String#replace); caught errors are handled inline.
      'no-unused-vars': [
        'error',
        { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
  {
    // client.js is loaded by the Web ModuleLoader in the browser.
    files: ['client.js'],
    languageOptions: { globals: { window: 'readonly', navigator: 'readonly' } },
  },
]
