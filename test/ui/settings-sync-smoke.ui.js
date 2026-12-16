/**
 * Smoke checks for the rendered settings page.
 *
 * These prove the UI layer works end to end: the bundle installs into a real
 * DSH, its client module loads, and the section renders in the settings
 * screen. Behaviour (upload, download, rollback) stays in the HTTP-level
 * end-to-end tests until a UI spec needs the rendered page to prove it.
 */
import { expect, test } from '../support/ui/fixtures.js'

test.describe('settings sync page', () => {
  test('the settings screen lists the section and opens it', async ({ shell, settingsSync }) => {
    await shell.openSettings()
    await expect(settingsSync.navEntry, 'the settings navigation offers the plugin section').toBeVisible()
    await settingsSync.navEntry.click()
    await expect(settingsSync.heading, 'the section opens under its own title').toBeVisible()
  })

  test('the section shows every card and the sync actions', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    for (const name of /** @type {const} */ (['Environment', 'Repository', 'Plugin data', 'Status', 'Version history'])) {
      await expect(settingsSync.card(name), `the ${name} card is rendered`).toBeVisible()
    }
    await expect(settingsSync.check, 'the status card offers a check').toBeVisible()
    await expect(settingsSync.upload, 'the upload button names the target environment').toHaveText('Upload to Default')
    await expect(settingsSync.download).toBeVisible()
    await expect(settingsSync.rollback).toBeVisible()
  })
})
