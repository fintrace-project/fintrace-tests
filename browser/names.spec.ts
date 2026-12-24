import { expect, test, type Account, type Category, type Workspace } from './fixtures.ts'

// §4.13.2: a name is any visible text up to 60 characters, so punctuation and emoji pass
test('a workspace, an account and a category take names with a full stop, a solidus and an emoji', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  const workspaceName = `Dr. Smith's A/C 🏖️ ${Date.now()}`
  await page.goto(`/w/${workspace.id}/settings`)
  await page.getByLabel('Name', { exact: true }).fill(workspaceName)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await expect
    .poll(async () => (await core.get<Workspace & { name: string }>(`/workspaces/${workspace.id}`)).name)
    .toBe(workspaceName)

  const dialog = page.getByRole('dialog')
  await page.goto(`/w/${workspace.id}/accounts`)
  await page.getByRole('button', { name: 'Add account' }).click()
  await dialog.getByLabel('Name', { exact: true }).fill('Card No. 2 / joint 💳')
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Card No. 2 / joint 💳')).toBeVisible()
  const accounts = await core.get<{ items: Account[] }>(`/workspaces/${workspace.id}/accounts`)
  expect(accounts.items.map((each) => each.name)).toContain('Card No. 2 / joint 💳')

  await page.goto(`/w/${workspace.id}/categories`)
  await page.getByRole('region', { name: 'Expense' }).getByRole('button', { name: 'New category' }).click()
  await dialog.getByLabel('Name').fill('Coffee & tea ☕ 50%/day')
  await dialog.getByRole('button', { name: 'Add' }).click()
  await expect(dialog).toBeHidden()
  const categories = await core.get<{ items: Category[] }>(`/workspaces/${workspace.id}/categories`)
  expect(categories.items.map((each) => each.name)).toContain('Coffee & tea ☕ 50%/day')
})

test('a no-break space in a name is refused under the field, and nothing reaches Core', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  await page.goto(`/w/${workspace.id}/accounts`)
  await page.getByRole('button', { name: 'Add account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('Cash\u00A0box')
  await dialog.getByRole('button', { name: 'Add account' }).click()

  await expect(
    dialog.getByText('Use visible characters; no tabs, special spaces or joined emoji'),
  ).toBeVisible()
  await expect(dialog).toBeVisible()
  const accounts = await core.get<{ items: Account[] }>(`/workspaces/${workspace.id}/accounts`)
  expect(accounts.items.map((each) => each.name)).not.toContain('Cash\u00A0box')
})
