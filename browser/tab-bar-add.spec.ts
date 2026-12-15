import type { Page } from '@playwright/test'
import { expect, NEGATIVE, test, type Account, type Workspace } from './fixtures.ts'

// By its markup: while the + opens the form, the modal hides the bar from role queries. The sidebar's nav, hidden
// on a phone, carries the same name.
const tabBar = (page: Page) => page.locator('nav[aria-label="Workspace sections"]').filter({ visible: true })

test("the tab bar's + sits in its middle and adds an operation", async ({ page, ledger }) => {
  const { workspace, account } = ledger
  await page.goto(`/w/${workspace.id}`)

  const bar = tabBar(page)
  const add = bar.getByRole('button', { name: 'Add operation' })
  await expect(bar.locator(':scope > *')).toHaveText(['Overview', 'Accounts', '', 'Operations', 'Statistics'])
  const barBox = (await bar.boundingBox())!
  const addBox = (await add.boundingBox())!
  expect(Math.abs(addBox.x + addBox.width / 2 - (barBox.x + barBox.width / 2))).toBeLessThan(2)

  await add.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { expanded: false, name: new RegExp(account.name) })).toBeVisible()
  await dialog.getByLabel('Amount').fill('12')
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()
})

test('the bar stays under the open form: its × closes the form, a tab closes it and goes there', async ({
  page,
  ledger,
}) => {
  await page.goto(`/w/${ledger.workspace.id}`)
  const bar = tabBar(page)
  await bar.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Amount')).toBeVisible()

  // The form ends where the bar begins
  const formBox = (await dialog.boundingBox())!
  const barBox = (await bar.boundingBox())!
  expect(formBox.y + formBox.height).toBeLessThanOrEqual(barBox.y + 1)

  // The open modal hides the rest of the page from assistive technology, so the bar is reached by its markup
  await bar.locator('button[aria-label="Close"]').click()
  await expect(dialog).toBeHidden()
  await expect(bar.getByRole('button', { name: 'Add operation' })).toBeVisible()

  await bar.getByRole('button', { name: 'Add operation' }).click()
  await expect(dialog.getByLabel('Amount')).toBeVisible()
  await bar.locator('a', { hasText: 'Statistics' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/statistics/)
})

test("on an account's page the + starts the form on that account", async ({ page, core, ledger }) => {
  const { workspace } = ledger
  const savings = await core.post<Account>(`/workspaces/${workspace.id}/accounts`, {
    name: 'Savings',
    currency: 'EUR',
  })
  await page.goto(`/w/${workspace.id}/accounts/${savings.id}`)

  await tabBar(page).getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  // The account is fixed, so the form offers no other
  await expect(dialog.getByRole('button', { expanded: false, name: /Wallet/ })).toHaveCount(0)
  await dialog.getByLabel('Amount').fill('9')
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(/^Balance /)).toHaveText(NEGATIVE('9.00'))
})

test('an archived workspace has no +, its four tabs spread across the bar', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  const current = await core.get<Workspace>(`/workspaces/${workspace.id}`)
  await core.post(`/workspaces/${workspace.id}/archive?version=${current.version}`, undefined)
  await page.goto(`/w/${workspace.id}`)

  await expect(tabBar(page).getByRole('link')).toHaveCount(4)
  await expect(tabBar(page).getByRole('button', { name: 'Add operation' })).toHaveCount(0)
})

test('with no account the form sends to the accounts, closing itself, from any page', async ({
  page,
  core,
}) => {
  const workspace = await core.post<Workspace>('/workspaces', {
    workspaceName: `Browser flow ${Date.now()}`,
    defaultCurrency: 'EUR',
  })
  try {
    const dialog = page.getByRole('dialog')
    for (const start of [`/w/${workspace.id}`, `/w/${workspace.id}/accounts`]) {
      await page.goto(start)
      await tabBar(page).getByRole('button', { name: 'Add operation' }).click()
      await dialog.getByRole('link', { name: 'Go to accounts' }).click()
      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL(new RegExp(`/w/${workspace.id}/accounts$`))
    }
  } finally {
    await core.deleteWorkspaceIfThere(workspace.id)
  }
})

test('with one account the transfer form sends to the accounts, closing itself', async ({ page, ledger }) => {
  await page.goto(`/w/${ledger.workspace.id}`)
  await tabBar(page).getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('label', { hasText: 'Transfer' }).click()
  await dialog.getByRole('link', { name: 'Go to accounts' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/w/${ledger.workspace.id}/accounts$`))
})
