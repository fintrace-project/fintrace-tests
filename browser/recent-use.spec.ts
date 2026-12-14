import type { Locator, Page } from '@playwright/test'
import {
  expect,
  localDaysAgo,
  test,
  type Account,
  type Category,
  type Core,
  type Workspace,
} from './fixtures.ts'

// Every expected order below differs from the creation order both ways and from the names' order, so only
// sorting by the last write passes

// A tile's name is its badge, if any, then its name and, for an account, its balance; the pill's starts "Account"
const tiles = (scope: Page | Locator, names: string[]) =>
  scope.getByRole('button', { name: new RegExp(`^(\\d+ subcategor\\w+ )?(${names.join('|')})\\b`) })

test('the pickers put the account and the top-level category used last first', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, expenseRoot } = ledger
  const account = (name: string) =>
    core.post<Account>(`/workspaces/${workspace.id}/accounts`, { name, currency: 'EUR' })
  const category = (name: string, parentId: string) =>
    core.post<Category>(`/workspaces/${workspace.id}/categories`, { name, parentId })

  const alpha = await account('Alpha')
  await account('Zulu')
  const food = await category('Food', expenseRoot.id)
  const groceries = await category('Groceries', food.id)
  await category('Bills', expenseRoot.id)
  await category('Travel', expenseRoot.id)
  // Touches Alpha and Groceries, never Food itself
  await core.post(`/workspaces/${workspace.id}/operations`, {
    amount: 5,
    kind: 'EXPENSE',
    accountId: alpha.id,
    categoryId: groceries.id,
    occurredAt: await localDaysAgo(page, 0),
  })

  await page.goto(`/w/${workspace.id}`)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const form = page.getByRole('dialog')
  // A new operation starts on the account used last
  const pill = form.getByRole('button', { expanded: false, name: /Alpha/ })
  await expect(pill).toBeVisible()

  // Food ranks by Groceries, used last; the others by their creation, Others seeded first of all
  await expect(tiles(form, ['Food', 'Bills', 'Travel', 'Others'])).toHaveText([
    /Food/,
    /Travel/,
    /Bills/,
    /Others/,
  ])

  await pill.click()
  await expect(tiles(form, ['Wallet', 'Alpha', 'Zulu'])).toHaveText([/Alpha/, /Zulu/, /Wallet/])
})

async function createWorkspace(core: Core, name: string): Promise<Workspace> {
  return core.post<Workspace>('/workspaces', { workspaceName: name, defaultCurrency: 'EUR' })
}

async function deleteWorkspace(core: Core, { id }: Workspace) {
  const current = await core.get<Workspace>(`/workspaces/${id}`)
  await core.delete(`/workspaces/${id}?version=${current.version}`)
}

test('the workspaces page and the workspace sheet put the workspace used last first', async ({
  page,
  core,
}) => {
  const stamp = `Recent ${Date.now()}`
  const created: Workspace[] = []
  try {
    for (const name of ['X', 'Y', 'Z']) created.push(await createWorkspace(core, `${stamp} ${name}`))
    // A write in Y touches it; creating X and Z touched them at their creation
    await core.post(`/workspaces/${created[1]!.id}/accounts`, { name: 'Wallet', currency: 'EUR' })
    const order = [`${stamp} Y`, `${stamp} Z`, `${stamp} X`]

    await page.goto('/workspaces')
    const cards = page.getByRole('link', { name: new RegExp(stamp) })
    await expect(cards).toHaveCount(3)
    for (const [at, name] of order.entries()) await expect(cards.nth(at)).toContainText(name)

    await page.goto(`/w/${created[0]!.id}`)
    await page.getByRole('button', { name: new RegExp(`${stamp} X`) }).click()
    const sheet = page
      .getByRole('navigation', { name: 'Workspaces' })
      .getByRole('link', { name: new RegExp(stamp) })
    await expect(sheet).toHaveCount(3)
    for (const [at, name] of order.entries()) await expect(sheet.nth(at)).toContainText(name)
  } finally {
    for (const workspace of created) await deleteWorkspace(core, workspace)
  }
})
