/**
 * Page object for the DSH Web shell around the plugin.
 *
 * The shell belongs to DSH, not to this plugin: only the few controls needed
 * to reach the settings page are modelled here, by role and accessible name.
 */
import { waitFor } from '../../wait.js'

/** Modal surfaces, and only the visible ones: DSH keeps closed dialogs mounted. */
const VISIBLE_DIALOG = '[role="dialog"]:visible'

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
    // First-run dialogs of a home without a credential: the preview notice
    // shows on the very first load, the sign-in prompt on every load.
    this.previewNotice = page.getByRole('dialog', { name: 'Preview Notice' })
    this.signInPrompt = page.getByRole('dialog', { name: 'Get started' })
  }

  /** Sign in with the boot token and dismiss the first-run dialogs. */
  async open() {
    await this.page.goto(this.dsh.loginUrl)
    await this.accountMenu.waitFor()
    await this.dismissFirstRunDialogs()
  }

  /** Open the settings screen from the account menu. */
  async openSettings() {
    await this.accountMenu.click()
    await this.settingsMenuItem.click()
  }

  /**
   * Close the dialogs a credential-less home opens on load.
   *
   * Both are modal, so every click on the shell is rejected while either is
   * up, and they arrive a moment after the first paint. A home without a
   * credential always ends on the sign-in prompt, so waiting for a dialog to
   * appear and then closing whatever is showing until none is left settles
   * the page in every order the two can arrive in, without a guessed sleep.
   *
   * Playwright's `addLocatorHandler` looks like the tool for this, but it
   * waits for the intercepted dialog to hide before continuing, and that
   * wait loses the race when the second dialog is queued behind the first.
   */
  async dismissFirstRunDialogs() {
    const controls = [
      [this.previewNotice, 'Continue'],
      [this.signInPrompt, 'Close'],
    ]
    await this.page.locator(VISIBLE_DIALOG).first().waitFor({ timeout: 20_000 })
    await waitFor(
      async () => {
        for (const [dialog, name] of controls) {
          const control = dialog.getByRole('button', { name, exact: true })
          if (await control.isVisible().catch(() => false)) {
            // A dialog that is still animating refuses the click; the next
            // round retries it, so a refused click is not a test failure.
            await control.click({ timeout: 2000 }).catch(() => {})
          }
        }
        return (await this.page.locator(VISIBLE_DIALOG).count()) === 0
      },
      { timeoutMs: 20_000, intervalMs: 100, label: 'the first-run dialogs to close' },
    )
  }
}
