import type { Locator, Page } from '@playwright/test'
import { expect, localDaysAgo, pickAccounts, test, type Account, type Category } from './fixtures.ts'

const history = (page: Page) => page.getByRole('region', { name: 'History' })

const categoriesMenu = (page: Page) => page.getByRole('button', { name: 'Categories', exact: true })
// A row reads as its name, then its total when it has one
const row = (scope: Page | Locator, name: string) =>
  scope.getByRole('checkbox', { name: new RegExp(`^${name}( |$)`) })

// Exactly these top-level expense categories: both branches unticked, each ticked, then Apply
async function pickCategories(page: Page, names: string[]) {
  await categoriesMenu(page).click()
  const popover = page.getByRole('dialog')
  const kinds = popover.getByRole('group', { name: 'Category kind' })
  await kinds.getByRole('button', { name: 'Income' }).click()
  await row(popover, 'All income').uncheck()
  await kinds.getByRole('button', { name: 'Expenses' }).click()
  await row(popover, 'All expenses').uncheck()
  for (const name of names) await row(popover, name).check()
  await popover.getByRole('button', { name: 'Apply' }).click()
  await expect(popover).toBeHidden()
}

test('the operations page filters its feed by account and by category, and keeps them in the address', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account: wallet, expenseRoot } = ledger
  const base = `/workspaces/${workspace.id}`
  const card = await core.post<Account>(`${base}/accounts`, { name: 'Card', currency: 'EUR' })
  const food = await core.post<Category>(`${base}/categories`, { name: 'Food', parentId: expenseRoot.id })
  const groceries = await core.post<Category>(`${base}/categories`, { name: 'Groceries', parentId: food.id })
  const bills = await core.post<Category>(`${base}/categories`, { name: 'Bills', parentId: expenseRoot.id })
  const occurredAt = await localDaysAgo(page, 0)
  const stamp = Date.now()
  const grocery = `grocery ${stamp}`
  const bill = `bill ${stamp}`
  const moved = `moved ${stamp}`
  const expense = (accountId: string, categoryId: string, comment: string) =>
    core.post(`${base}/operations`, {
      amount: 5,
      kind: 'EXPENSE',
      accountId,
      categoryId,
      occurredAt,
      comment,
    })
  await expense(wallet.id, groceries.id, grocery)
  await expense(card.id, bills.id, bill)
  await core.post(`${base}/transfers`, {
    occurredAt,
    source: { accountId: wallet.id, amount: 10 },
    target: { accountId: card.id, amount: 10 },
    comment: moved,
  })

  // An account: its operations, and a transfer touching it on either leg
  await page.goto(`/w/${workspace.id}/operations`)
  await expect(history(page)).toContainText(grocery)
  await pickAccounts(page, ['Card'])
  await expect(page).toHaveURL(new RegExp(`accounts=${card.id}`))
  await expect(history(page)).toContainText(bill)
  await expect(history(page)).toContainText(moved)
  await expect(history(page)).not.toContainText(grocery)

  // A category takes its subcategories in, and never a transfer; with the account, nothing matches both
  await pickAccounts(page, ['Wallet', 'Card'])
  await expect(page).not.toHaveURL(/accounts=/)
  await pickCategories(page, ['Food'])
  await expect(page).toHaveURL(new RegExp(`categories=${food.id}$`))
  await expect(history(page)).toContainText(grocery)
  await expect(history(page)).not.toContainText(bill)
  await expect(history(page)).not.toContainText(moved)

  await page.reload()
  await expect(categoriesMenu(page)).toContainText('Food')
  await expect(history(page)).toContainText(grocery)

  await page.goto(`/w/${workspace.id}/operations?accounts=${card.id}&categories=${food.id}`)
  await expect(history(page)).toContainText('No operations match these filters.')
  await history(page).getByRole('button', { name: 'Clear filters' }).click()
  await expect(history(page)).toContainText(bill)
  await expect(history(page)).toContainText(grocery)
})

test('an id the workspace does not hold narrows nothing', async ({ page, ledger }) => {
  await page.goto(`/w/${ledger.workspace.id}/operations?categories=01900000-0000-7000-8000-000000000000`)
  await expect(categoriesMenu(page)).toContainText('All categories')
  await expect(history(page)).toContainText('No operations yet.')
})

test('a category ticks with its subcategories, and a part of it sends only the part', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, expenseRoot } = ledger
  const base = `/workspaces/${workspace.id}`
  const { items } = await core.get<{ items: Category[] }>(`${base}/categories`)
  const incomeRoot = items.find((category) => category.systemCode === 'INCOME_ROOT')!
  const transport = await core.post<Category>(`${base}/categories`, {
    name: 'Transport',
    parentId: expenseRoot.id,
  })
  const taxi = await core.post<Category>(`${base}/categories`, { name: 'Taxi', parentId: transport.id })
  await core.post<Category>(`${base}/categories`, { name: 'Fuel', parentId: transport.id })
  const salary = await core.post<Category>(`${base}/categories`, { name: 'Salary', parentId: incomeRoot.id })
  await page.goto(`/w/${workspace.id}/operations`)
  // The form takes the focus once loaded, which would close a popover opened before
  await expect(page.getByRole('textbox', { name: 'Amount' })).toBeFocused()

  await categoriesMenu(page).click()
  const popover = page.getByRole('dialog')
  await row(popover, 'All expenses').uncheck()
  await row(popover, 'Transport').check()
  await popover.getByRole('button', { name: 'Transport subcategories' }).click()
  await expect(row(popover, 'Taxi')).toBeChecked()
  await row(popover, 'Fuel').uncheck()
  await expect(popover).toContainText('1 of 2 subcategories')

  // Searching shows the matches under their parents
  await popover.getByRole('searchbox', { name: 'Search categories' }).fill('tax')
  await expect(row(popover, 'Taxi')).toBeVisible()
  await expect(row(popover, 'Fuel')).toHaveCount(0)
  await popover.getByRole('searchbox', { name: 'Search categories' }).fill('')

  // The other branch's ticks stay in the same draft: nothing of income but Salary
  await popover.getByRole('group', { name: 'Category kind' }).getByRole('button', { name: 'Income' }).click()
  await row(popover, 'All income').uncheck()
  await row(popover, 'Salary').check()
  await popover.getByRole('button', { name: 'Apply' }).click()

  await expect(page).toHaveURL(new RegExp(`categories=(${taxi.id}%2C${salary.id}|${salary.id}%2C${taxi.id})`))
  await expect(categoriesMenu(page)).toContainText('2 categories')
})

// The overview shows its feed from the desktop's width only
test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false })

  test("the overview's feed, the desktop's main one, filters the same way", async ({
    page,
    core,
    ledger,
  }) => {
    const { workspace, account: wallet } = ledger
    const base = `/workspaces/${workspace.id}`
    const card = await core.post<Account>(`${base}/accounts`, { name: 'Card', currency: 'EUR' })
    const occurredAt = await localDaysAgo(page, 0)
    const stamp = Date.now()
    for (const [accountId, comment] of [
      [wallet.id, `wallet ${stamp}`],
      [card.id, `card ${stamp}`],
    ]) {
      await core.post(`${base}/operations`, { amount: 5, kind: 'EXPENSE', accountId, occurredAt, comment })
    }

    await page.goto(`/w/${workspace.id}`)
    const feed = page.getByRole('region', { name: 'Operations' })
    await expect(feed).toContainText(`wallet ${stamp}`)
    await pickAccounts(page, ['Card'])
    await expect(page).toHaveURL(new RegExp(`/w/${workspace.id}\\?accounts=${card.id}$`))
    await expect(feed).toContainText(`card ${stamp}`)
    await expect(feed).not.toContainText(`wallet ${stamp}`)
  })
})
