/** Poll for an asynchronous condition instead of sleeping for a guessed time. */

/**
 * Resolve once `predicate` returns a truthy value; reject on timeout.
 *
 * @template T
 * @param {() => T | Promise<T>} predicate
 * @param {{ timeoutMs?: number, intervalMs?: number, label?: string }} [options]
 * @returns {Promise<T>}
 */
export async function waitFor(predicate, options = {}) {
  const { timeoutMs = 10_000, intervalMs = 50, label = 'condition' } = options
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() <= deadline) {
    try {
      const value = await predicate()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  const detail = lastError ? `: ${lastError.message}` : ''
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}${detail}`)
}
