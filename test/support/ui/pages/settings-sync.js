/**
 * Page object for the plugin's settings section (Settings → Settings sync).
 *
 * Locators use roles and the English labels from the `EN` table in
 * `client.js`; the UI layer runs with the `en-US` locale. When a label changes
 * in `client.js`, change it here and nowhere else.
 */
export class SettingsSyncPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page
    this.navEntry = page.getByRole('button', { name: 'Settings sync', exact: true })
    this.heading = page.getByRole('heading', { name: 'Settings sync', level: 2 })
    this.reportProblem = page.getByRole('button', { name: 'Report a problem' })
    this.repositoryLink = page.getByRole('link', { name: 'Open the GitHub repository' })
    this.check = page.getByRole('button', { name: 'Check', exact: true })
    this.upload = page.getByRole('button', { name: /^Upload to / })
    this.download = page.getByRole('button', { name: 'Download and apply' })
    this.rollback = page.getByRole('button', { name: 'Roll back', exact: true })
    this.exportArchive = page.getByRole('button', { name: 'Export archive' })
    this.loadArchive = page.getByRole('button', { name: 'Load a zip' })
    this.archiveRollback = page.getByRole('button', { name: 'Roll back the archive restore' })
    this.chooseArchiveFolder = page.getByRole('button', { name: 'Choose the archive folder' })
    this.folderPicker = page.getByRole('dialog', { name: 'Choose the archive folder' })
    this.closePicker = this.folderPicker.getByRole('button', { name: 'Close' })
    this.exportedArchive = page.getByText(/^web_main_\d{8}-\d{6}_.+\.zip$/).first()
    this.connectionToggle = page.getByRole('button', { name: /^(Connection settings|Hide connection settings)$/ })
    this.syncBackend = page.getByLabel('Sync backend')
    this.remoteState = page.getByRole('img', { name: /^(Configured|Not configured)$/ })
    // The remote-environment list folds behind its summary line; the refresh
    // action shares that line rather than standing on a row of its own.
    this.discoveryDetails = page.locator('details').filter({ hasText: 'Environments on the remote' })
    this.discoverySummary = this.discoveryDetails.locator('summary')
    this.findEnvironments = this.discoverySummary.getByRole('button', { name: 'Find environments' })
    // Remote sync and the archive folder each fold one version list; the remote
    // card comes first on the page, the archive card second.
    const toggles = page.getByRole('button', { name: /^(View version history|Hide version history)$/ })
    const refreshes = page.getByRole('button', { name: 'Refresh', exact: true })
    this.historyToggle = toggles.first()
    this.historyRefresh = refreshes.first()
    this.archiveHistoryToggle = toggles.nth(1)
    this.archiveHistoryRefresh = refreshes.last()
  }

  /**
   * The tooltip that names one icon action.
   * @param {import('@playwright/test').Locator} button
   */
  tooltipOf(button) {
    return button.locator('xpath=following-sibling::span[1]')
  }

  /**
   * Heading of one card on the page.
   * @param {'Environment' | 'Remote sync' | 'Portable archive' | 'Plugin data'} name
   */
  card(name) {
    return this.page.getByRole('heading', { name, level: 3 })
  }

  /**
   * Open the section from the settings screen.
   * @param {import('./shell.js').ShellPage} shell
   */
  async open(shell) {
    await shell.openSettings()
    await this.navEntry.click()
    await this.heading.waitFor()
  }

  /** Expand the plugin data recommended list. */
  async showRecommendedList() {
    await this.page.getByText('Recommended list', { exact: true }).click()
  }

  /**
   * One visible entry of the plugin data recommended list.
   * @param {string} text - the label and path the row shows
   */
  recommendedEntry(text) {
    return this.page.getByText(text, { exact: true })
  }
}
