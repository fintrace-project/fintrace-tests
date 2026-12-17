import { expect, test, type Account } from './fixtures.ts'

test("an account's icon is picked on Add, changed and cleared in Edit, Core keeping each", async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  const accounts = `/workspaces/${workspace.id}/accounts`
  const iconOf = async (name: string) =>
    (await core.get<{ items: Account[] }>(accounts)).items.find((each) => each.name === name)?.icon ?? null
  await page.goto(`/w/${workspace.id}/accounts`)
  const dialog = page.getByRole('dialog')

  await page.getByRole('button', { name: 'Add account' }).click()
  await dialog.getByLabel('Name', { exact: true }).fill('Vault')
  await dialog.getByLabel('Balance today (optional)').fill('25')
  await dialog.getByRole('button', { name: 'Choose an icon' }).click()
  await dialog.getByLabel('Search icons').fill('safe')
  await dialog.getByRole('button', { name: 'Safe', exact: true }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  // What was typed survives the picker
  await expect(dialog.getByLabel('Balance today (optional)')).toHaveValue('25')
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => iconOf('Vault')).toBe('icon.finance.safe')

  await page.getByRole('button', { name: 'Actions for Vault' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  // Currency and opening balance are history once created: Edit offers name and icon alone
  await expect(dialog.getByLabel('Currency')).toHaveCount(0)
  await expect(dialog.getByLabel('Balance today (optional)')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Choose an icon' }).click()
  await dialog.getByLabel('Search icons').fill('savings')
  await dialog.getByRole('button', { name: 'Savings', exact: true }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => iconOf('Vault')).toBe('icon.finance.savings')

  await page.getByRole('button', { name: 'Actions for Vault' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await dialog.getByRole('button', { name: 'Choose an icon' }).click()
  await dialog.getByRole('button', { name: 'No icon' }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => iconOf('Vault')).toBeNull()
})

test('an account is edited, archived and restored, taking no entries while archived', async ({
  page,
  ledger,
}) => {
  const { workspace, account } = ledger
  await page.goto(`/w/${workspace.id}/accounts`)

  await page.getByRole('button', { name: 'Actions for Wallet' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('Purse')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  const menu = page.getByRole('button', { name: 'Actions for Purse' })
  await menu.click()
  await page.getByRole('menuitem', { name: 'Archive' }).click()
  await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible()
  await expect(menu).toHaveCount(0)

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Purse' })).toBeVisible()
  // The tab bar's + still opens the form, which never offers an archived account: here none is left open
  await page.getByRole('button', { name: 'Add operation' }).click()
  const form = page.getByRole('dialog')
  await expect(form.getByText('this workspace has none open')).toBeVisible()
  await expect(form.getByLabel('Amount')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()

  await page.goto(`/w/${workspace.id}/accounts`)
  await page.getByRole('button', { name: 'Restore' }).click()
  await expect(menu).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(0)
})
