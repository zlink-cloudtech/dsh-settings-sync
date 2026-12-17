import { expect, test } from '../support/ui/fixtures.js'

test.describe('plugin data reference list', () => {
  test("the reference list offers this profile's Plugin Market favorites", async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    await settingsSync.showReferenceList()
    await expect(
      settingsSync.referenceEntry('Plugin Market favorites · profiles/web/.dsh-market/state.json'),
      'the reference list names the Plugin Market state file of this profile',
    ).toBeVisible()
  })
})
