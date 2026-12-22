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
    this.check = page.getByRole('button', { name: 'Check', exact: true })
    this.upload = page.getByRole('button', { name: /^Upload to / })
    this.download = page.getByRole('button', { name: 'Download and apply' })
    this.rollback = page.getByRole('button', { name: 'Roll back' })
  }

  /**
   * Heading of one card on the page.
   * @param {'Environment' | 'Repository' | 'Plugin data' | 'Status' | 'Version history'} name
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
