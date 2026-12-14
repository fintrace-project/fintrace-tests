import { expect, test, type Category, type Workspace } from './fixtures.ts'

// The phone's Operations page: the workspace's feed, the tab bar's + adding to it
test("an operation added by the tab bar's + on the Operations page leads the feed", async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, expenseRoot } = ledger
  const groceries = await core.post<Category>(`/workspaces/${workspace.id}/categories`, {
    name: 'Groceries',
    parentId: expenseRoot.id,
  })
  const comment = `added here ${Date.now()}`

  await page.goto(`/w/${workspace.id}/operations`)
  // No form on the page itself
  await expect(page.getByLabel('Amount')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('7')
  await dialog.getByRole('button', { name: groceries.name }).click()
  await dialog.getByLabel('Comment (optional)').fill(comment)
  await dialog.getByRole('button', { name: 'Add expense' }).click()

  await expect(dialog).toBeHidden()
  await expect(page.getByRole('region', { name: 'History' })).toContainText(comment)
  await expect(page).toHaveURL(new RegExp(`/w/${workspace.id}/operations$`))
})

test('the tab bar holds Operations on a phone', async ({ page, ledger }) => {
  await page.goto(`/w/${ledger.workspace.id}/operations`)
  const tabs = page.getByRole('navigation', { name: 'Workspace sections' }).getByRole('link')
  await expect(tabs).toHaveText(['Overview', 'Accounts', 'Operations', 'Statistics'])
  await expect(tabs.nth(2)).toHaveAttribute('aria-current', 'page')
})

test('an archived workspace shows its feed on the Operations page, with no way to add', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  const current = await core.get<Workspace>(`/workspaces/${workspace.id}`)
  await core.post(`/workspaces/${workspace.id}/archive?version=${current.version}`, {})

  await page.goto(`/w/${workspace.id}/operations`)
  await expect(page.getByText('This workspace is archived.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'History' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add operation' })).toHaveCount(0)
})
