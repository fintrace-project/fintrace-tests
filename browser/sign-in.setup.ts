import { existsSync } from 'node:fs'
import { expect, test as setup, type APIRequestContext } from '@playwright/test'
import { credentials, SESSION } from './session.ts'

const BY_HAND_MS = 5 * 60_000

// Takes the `context` rather than a page: a headed browser shows a window only once a page opens, so a session
// still good from a run with --no-logout skips signing in without one
setup(
  'a visitor signs in through the realm and lands on their workspaces',
  async ({ context, playwright, baseURL }) => {
    if (existsSync(SESSION)) {
      const saved = await playwright.request.newContext({ baseURL, storageState: SESSION })
      const reused = await stillSignedIn(saved, baseURL!)
      await saved.dispose()
      if (reused) {
        console.log(`Reusing the session in ${SESSION}`)
        return
      }
    }

    const page = await context.newPage()
    await page.goto('/')
    await expect(page).toHaveURL(/\/welcome$/)
    // Dismissed once here, the notice's cookie travels with the saved session
    await page.getByRole('button', { name: 'Got it' }).click()
    await page.getByRole('link', { name: 'Sign in', exact: true }).filter({ visible: true }).first().click()

    if (credentials) {
      // Keycloak's own form; its field ids are stable across its themes
      await page.locator('#username').fill(credentials.username)
      await page.locator('#password').fill(credentials.password)
      await page.locator('#kc-login').click()
    } else {
      setup.setTimeout(BY_HAND_MS + 30_000)
      console.log('Sign in as the test user in the browser window that opened; waiting up to 5 minutes')
    }

    await expect(page).toHaveURL(/\/workspaces$/, { timeout: credentials ? undefined : BY_HAND_MS })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await context.storageState({ path: SESSION })
  },
)

async function stillSignedIn(request: APIRequestContext, baseURL: string): Promise<boolean> {
  const response = await request.get('/api/v1/workspaces', { headers: { Origin: new URL(baseURL).origin } })
  return response.ok()
}
