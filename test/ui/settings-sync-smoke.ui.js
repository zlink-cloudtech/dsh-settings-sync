/**
 * Smoke checks for the rendered settings page.
 *
 * These prove the UI layer works end to end: the bundle installs into a real
 * DSH, its client module loads, and the section renders in the settings
 * screen. Behaviour (upload, download, rollback) stays in the HTTP-level
 * end-to-end tests until a UI spec needs the rendered page to prove it.
 */
import path from 'node:path'

import { api } from '../support/dsh.js'
import { expect, test } from '../support/ui/fixtures.js'

test.describe('settings sync page', () => {
  test('the settings screen lists the section and opens it', async ({ shell, settingsSync }) => {
    await shell.openSettings()
    await expect(settingsSync.navEntry, 'the settings navigation offers the plugin section').toBeVisible()
    await settingsSync.navEntry.click()
    await expect(settingsSync.heading, 'the section opens under its own title').toBeVisible()
    await expect(settingsSync.repositoryLink, 'the title links to the plugin repository').toHaveAttribute('href', 'https://github.com/zlink-cloudtech/dsh-settings-sync')
    await expect(settingsSync.repositoryLink, 'the repository opens in a new tab').toHaveAttribute('target', '_blank')
  })

  test('the section shows every card and the sync actions', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    for (const name of /** @type {const} */ (['Environment', 'Remote sync', 'Portable archive', 'Plugin data'])) {
      await expect(settingsSync.card(name), `the ${name} card is rendered`).toBeVisible()
    }
    await expect(settingsSync.check, 'the remote sync card offers a check').toBeVisible()
    await expect(settingsSync.upload, 'the upload icon is named after the target environment').toHaveAccessibleName('Upload to Default')
    await expect(settingsSync.download).toBeVisible()
    await expect(settingsSync.rollback).toBeVisible()
    await expect(settingsSync.exportArchive).toBeVisible()
    await expect(settingsSync.loadArchive, 'the archive card loads a zip into its folder').toBeVisible()
    await expect(settingsSync.archiveRollback, 'the archive card has its own rollback').toBeDisabled()
  })

  test('the sync actions are icons that name themselves on hover', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    const tip = settingsSync.tooltipOf(settingsSync.download)
    await expect(tip, 'the name stays hidden until the icon is hovered').toBeHidden()
    await settingsSync.download.hover({ force: true })
    await expect(tip, 'hovering shows what the icon does').toHaveText('Download and apply')
    const rollbackTip = settingsSync.tooltipOf(settingsSync.rollback)
    await settingsSync.rollback.hover({ force: true })
    await expect(rollbackTip, 'a disabled icon still explains itself').toContainText('Roll back')
    await expect(rollbackTip).toContainText('No rollback point')
  })

  test('the version history stays folded until the reader opens it', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    await expect(settingsSync.historyToggle, 'the fold row offers the version history').toHaveText('View version history')
    await expect(settingsSync.historyRefresh, 'the list controls are hidden while folded').toBeHidden()
    await settingsSync.historyToggle.click()
    await expect(settingsSync.historyToggle).toHaveText('Hide version history')
    await expect(settingsSync.historyRefresh, 'opening the fold shows the list controls').toBeVisible()
    await settingsSync.historyToggle.click()
    await expect(settingsSync.historyRefresh, 'folding hides them again').toBeHidden()
  })

  test('the connection fields fold behind the sync target', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    // A home with no remote configured opens with the fields showing, so the
    // first setup is one step; the toggle still folds them away.
    await expect(settingsSync.syncBackend, 'an unconfigured device shows the connection fields').toBeVisible()
    await expect(settingsSync.remoteState, 'the remote sync title marks an unconfigured remote with an icon').toHaveAccessibleName('Not configured')
    await settingsSync.connectionToggle.click()
    await expect(settingsSync.syncBackend, 'the toggle folds the connection fields').toBeHidden()
    await settingsSync.connectionToggle.click()
    await expect(settingsSync.syncBackend).toBeVisible()
  })

  test('an export appears in the archive history, and the folder picker opens and closes', async ({ shell, settingsSync }) => {
    await settingsSync.open(shell)
    await expect(settingsSync.archiveHistoryToggle, 'the archive card folds its own version list').toHaveText('View version history')
    await settingsSync.exportArchive.click()
    await expect(settingsSync.archiveHistoryToggle, 'an export opens the archive history').toHaveText('Hide version history')
    await expect(settingsSync.exportedArchive, 'the export is listed under its naming rule').toBeVisible()
    await settingsSync.chooseArchiveFolder.click()
    await expect(settingsSync.folderPicker, 'the folder picker opens').toBeVisible()
    await settingsSync.closePicker.click()
    await expect(settingsSync.folderPicker).toBeHidden()
  })

  test('find environments lives on the disclosure line and refreshes without folding it', async ({ shell, settingsSync, dsh }) => {
    await settingsSync.open(shell)
    // A configured remote is what enables the refresh action; an unreachable
    // path is enough, since the point is the control, not a discovery result.
    await api(dsh.port, 'saveConfig', { repoUrl: path.join(dsh.root, 'missing-remote.git'), branch: 'main' })
    try {
      await shell.open()
      await settingsSync.open(shell)
      await expect(settingsSync.findEnvironments, 'the refresh action shares the disclosure summary line').toBeVisible()
      await settingsSync.discoverySummary.click()
      await expect(settingsSync.discoveryDetails, 'the disclosure opens').toHaveAttribute('open', '')
      await settingsSync.findEnvironments.click()
      await expect(settingsSync.discoveryDetails, 'refreshing the list keeps the disclosure open').toHaveAttribute('open', '')
    } finally {
      await api(dsh.port, 'saveConfig', { repoUrl: '' })
    }
  })
})
