/**
 * Page object for the DSH Web shell around the plugin.
 *
 * The shell belongs to DSH, not to this plugin: only the few controls needed
 * to reach the settings page are modelled here, by role and accessible name.
 */
export class ShellPage {
  /**
   * @param {import('@playwright/test').Page} page
   * @param {{ loginUrl: string }} dsh - the instance from the `dsh` fixture.
   */
  constructor(page, dsh) {
    this.page = page
    this.dsh = dsh
    this.accountMenu = page.getByRole('button', { name: 'Account menu' })
    this.settingsMenuItem = page.getByRole('menuitem', { name: /^Settings/ })
  }

  /** Sign in with the boot token and clear the first-run notices. */
  async open() {
    // A fresh home shows one-off notices that can appear at any moment and
    // block pointer input; dismiss them whenever they show up.
    // "Preview Notice" is dismissed with Continue; "Get started" (no model
    // configured) with its own Close button next to the heading.
    const previewNotice = this.page.getByRole('button', { name: 'Continue', exact: true })
    await this.page.addLocatorHandler(previewNotice, async () => {
      await previewNotice.click()
    })
    const getStarted = this.page.getByRole('heading', { name: 'Get started', exact: true })
    await this.page.addLocatorHandler(getStarted, async () => {
      await getStarted.locator('xpath=..').getByRole('button', { name: 'Close' }).click()
    })
    await this.page.goto(this.dsh.loginUrl)
    await this.accountMenu.waitFor()
  }

  /** Open the settings screen from the account menu. */
  async openSettings() {
    await this.accountMenu.click()
    await this.settingsMenuItem.click()
  }
}
