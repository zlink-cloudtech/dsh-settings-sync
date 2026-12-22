import { expect, test } from '../support/ui/fixtures.js'

test.describe('plugin data recommended list', () => {
  test('the recommended list offers DSH entries and hides data of plugins this profile lacks', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    await settingsSync.showRecommendedList()
    await expect(
      settingsSync.recommendedEntry('Global instructions · AGENTS.md'),
      'the recommended list offers the global instructions file DSH itself loads',
    ).toBeVisible()
    await expect(
      settingsSync.recommendedEntry('Plugin Market favorites · profiles/web/.dsh-market/state.json'),
      'Plugin Market favorites are not recommended while the market is not installed',
    ).toHaveCount(0)
  })
})
