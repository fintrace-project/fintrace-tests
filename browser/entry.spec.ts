import { expect, test, type Workspace } from './fixtures.ts'

// Entry is the app's own address, where sign-in returns: on a phone it opens the Operations page of the
// workspace last opened, the tab bar's + one tap from the form
test('entry on a phone lands on the Operations page of the workspace last opened', async ({
  page,
  ledger,
}) => {
  await page.goto(`/w/${ledger.workspace.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  await page.goto('/')
  await expect(page).toHaveURL(new RegExp(`/w/${ledger.workspace.id}/operations$`))
  await expect(page.getByRole('region', { name: 'History' })).toBeVisible()
  const tabs = page.getByRole('navigation', { name: 'Workspace sections' })
  await expect(tabs.getByRole('link', { name: 'Operations' })).toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('button', { name: 'Add operation' })).toBeVisible()
})

test('entry with no workspace opened lands on the list', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/workspaces$/)
})

test('entry after the last workspace was deleted lands on the list', async ({ page, core }) => {
  const workspace = await core.post<Workspace>('/workspaces', {
    workspaceName: `Browser flow ${Date.now()}`,
    defaultCurrency: 'EUR',
  })
  await page.goto(`/w/${workspace.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await core.deleteWorkspaceIfThere(workspace.id)

  await page.goto('/')
  await expect(page).toHaveURL(/\/workspaces$/)
})

test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false })

  test('entry lands on the list', async ({ page, ledger }) => {
    await page.goto(`/w/${ledger.workspace.id}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    await page.goto('/')
    await expect(page).toHaveURL(/\/workspaces$/)
  })
})

const challenge = {
  status: 403,
  headers: { 'cf-mitigated': 'challenge' },
  contentType: 'text/html',
  body: '<!DOCTYPE html>',
}

test("the edge's challenge reloads the page, which passes it", async ({ page }) => {
  let documents = 0
  page.on('request', (request) => {
    if (request.resourceType() === 'document') {
      documents++
    }
  })
  await page.route('**/api/v1/workspaces*', (route) =>
    documents < 2 ? route.fulfill(challenge) : route.continue(),
  )

  await page.goto('/workspaces')
  await expect.poll(() => documents).toBe(2)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Could not load workspaces.')).toHaveCount(0)
  await expect(page.getByText('You do not have access to do this.')).toHaveCount(0)
})

test('a challenge again within the minute is said, not reloaded in a loop', async ({ page }) => {
  await page.route('**/api/v1/workspaces*', (route) => route.fulfill(challenge))
  let loads = 0
  page.on('load', () => loads++)

  await page.goto('/workspaces')
  await expect(
    page.getByText("The connection's security check has expired. Reload the page to pass it again."),
  ).toBeVisible()
  expect(loads).toBe(2)
})
