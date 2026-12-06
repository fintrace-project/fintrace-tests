import type { Page } from '@playwright/test'
import { expect, localDaysAgo, test, type Account, type Core, type Ledger } from './fixtures.ts'

const statisticsOf = (ledger: Ledger) => `/w/${ledger.workspace.id}/statistics`
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Statistics sections' })
const periodKind = (page: Page) => page.getByRole('group', { name: 'Period type' })

async function operation(
  page: Page,
  core: Core,
  { workspace }: Ledger,
  { accountId, amount, kind, days }: { accountId: string; amount: number; kind: string; days: number },
) {
  await core.post(`/workspaces/${workspace.id}/operations`, {
    amount,
    kind,
    accountId,
    occurredAt: await localDaysAgo(page, days),
  })
}

const account = (core: Core, { workspace }: Ledger, name: string, currency: string) =>
  core.post<Account>(`/workspaces/${workspace.id}/accounts`, { name, currency })

// Exact: the header's user menu is "Account" while the user loads
const accountsMenu = (page: Page) => page.getByRole('button', { name: 'Accounts', exact: true })

// The account menu stays open while ticking, so it is closed by hand
async function tickAccount(page: Page, name: string): Promise<void> {
  await accountsMenu(page).click()
  await page.getByRole('menuitemcheckbox', { name, exact: true }).click()
  await page.keyboard.press('Escape')
}

test('the page and the old Charts address land on Summary, the filters kept', async ({ page, ledger }) => {
  await page.goto(`${statisticsOf(ledger)}?period=all`)
  await expect(page).toHaveURL(new RegExp(`/statistics/summary\\?period=all$`))
  await expect(tabs(page).getByRole('link', { name: 'Summary' })).toHaveAttribute('aria-current', 'page')

  await page.goto(`/w/${ledger.workspace.id}/charts?period=all`)
  await expect(page).toHaveURL(new RegExp(`/statistics/summary\\?period=all$`))
  await expect(periodKind(page).getByRole('button', { name: 'All time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('an old address shows what it showed', async ({ page, ledger }) => {
  const year = await page.evaluate(() => String(new Date().getFullYear()))

  // Charts' one account is the accounts picked, and with no period it showed this year
  await page.goto(`/w/${ledger.workspace.id}/charts?account=${ledger.account.id}`)
  await expect(page).toHaveURL(
    new RegExp(`/statistics/summary\\?accounts=${ledger.account.id}&period=${year}$`),
  )
  await expect(accountsMenu(page)).toHaveText(/Wallet/)

  // The old Statistics page was the breakdown: a switch to income opens Categories
  await page.goto(`${statisticsOf(ledger)}?kind=INCOME`)
  await expect(page).toHaveURL(new RegExp(`/statistics/categories\\?kind=INCOME$`))
})

test('switching tabs keeps the filters', async ({ page, ledger }) => {
  await page.goto(`${statisticsOf(ledger)}/summary?period=all`)

  await tabs(page).getByRole('link', { name: 'Categories' }).click()
  await expect(page).toHaveURL(new RegExp(`/statistics/categories\\?period=all$`))
  await expect(tabs(page).getByRole('link', { name: 'Categories' })).toHaveAttribute('aria-current', 'page')
  await expect(periodKind(page).getByRole('button', { name: 'All time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await tabs(page).getByRole('link', { name: 'Habits' }).click()
  await expect(page).toHaveURL(new RegExp(`/statistics/habits\\?period=all$`))
})

test('the account menu picks several accounts, and all of them is every account again', async ({
  page,
  core,
  ledger,
}) => {
  const savings = await account(core, ledger, 'Savings', 'EUR')
  await account(core, ledger, 'Dollars', 'USD')
  await page.goto(`${statisticsOf(ledger)}/summary`)

  await tickAccount(page, 'Wallet')
  const both = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/statistics/cashflow') && url.searchParams.getAll('accountIds').length === 2
  })
  await tickAccount(page, 'Savings')
  expect((await both).status()).toBe(200)
  await expect(accountsMenu(page)).toHaveText('2 accounts')
  await expect(page).toHaveURL(new RegExp(`accounts=${ledger.account.id}%2C${savings.id}`))

  await tickAccount(page, 'Dollars')
  await expect(accountsMenu(page)).toHaveText('All accounts')
  await expect(page).not.toHaveURL(/accounts=/)
})

test('a period running past the last operation says where they stop', async ({ page, core, ledger }) => {
  await operation(page, core, ledger, {
    accountId: ledger.account.id,
    amount: 20,
    kind: 'EXPENSE',
    days: 200,
  })

  await page.goto(`${statisticsOf(ledger)}/summary?period=all`)
  await expect(page.getByText(/^No operations after \w+ \d{4}\. The charts show/)).toBeVisible()

  // Last month, ended and after the last operation, holds none
  const lastMonth = await page.evaluate(() => {
    const now = new Date()
    const month = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    return `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`
  })
  await page.goto(`${statisticsOf(ledger)}/summary?period=${lastMonth}`)
  await expect(page.getByText(/^No operations after \w+ \d{4}, so this period has none\.$/)).toBeVisible()

  // This month has only begun: no gap yet
  await page.goto(`${statisticsOf(ledger)}/summary`)
  await expect(page.getByRole('group', { name: 'Period summary' })).toBeVisible()
  await expect(page.getByText(/^No operations after/)).toHaveCount(0)
})

test('with operations up to today there is no banner', async ({ page, core, ledger }) => {
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 20, kind: 'EXPENSE', days: 0 })
  await page.goto(`${statisticsOf(ledger)}/summary`)

  await expect(page.getByRole('group', { name: 'Period summary' })).toBeVisible()
  await expect(page.getByText(/^No operations after/)).toHaveCount(0)
})

test("the cash flow tab shows a month's net, income and expenses", async ({ page, core, ledger }) => {
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 100, kind: 'INCOME', days: 0 })
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 30, kind: 'EXPENSE', days: 0 })
  const year = await page.evaluate(() => String(new Date().getFullYear()))

  await page.goto(`${statisticsOf(ledger)}/cash-flow`)
  const months = page.getByRole('list', { name: `Months of ${year}` }).getByRole('listitem')
  await expect(months).toHaveCount(1)
  await expect(months.first()).toHaveText(/€70\.00.*\+€100\.00.*−€30\.00/)
})

test('the accounts tab shows balances by account, and by currency only for every account', async ({
  page,
  core,
  ledger,
}) => {
  const dollars = await account(core, ledger, 'Dollars', 'USD')
  await account(core, ledger, 'Savings', 'EUR')
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 40, kind: 'INCOME', days: 1 })
  await operation(page, core, ledger, { accountId: dollars.id, amount: 50, kind: 'INCOME', days: 1 })

  await page.goto(`${statisticsOf(ledger)}/accounts`)
  const byAccount = page.locator('section', { has: page.getByRole('heading', { name: 'By account' }) })
  const byCurrency = page.locator('section', { has: page.getByRole('heading', { name: 'By currency' }) })
  await expect(byAccount).toContainText(/Wallet.*€40\.00/)
  await expect(byAccount).toContainText(/Dollars.*US\$50\.00/)
  await expect(byCurrency).toContainText('USD')
  await expect(byCurrency).toContainText(/of the total/)

  // Two of the three accounts, still two currencies: Core totals by currency over every account only
  await tickAccount(page, 'Wallet')
  await tickAccount(page, 'Dollars')
  await expect(byAccount).not.toContainText('Savings')
  await expect(byCurrency).toContainText('Balances by currency cover every account')
})

test('the habits tab draws a year per row for all time, and a month in its year', async ({
  page,
  core,
  ledger,
}) => {
  await operation(page, core, ledger, {
    accountId: ledger.account.id,
    amount: 10,
    kind: 'EXPENSE',
    days: 400,
  })
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 10, kind: 'EXPENSE', days: 0 })
  const [thisYear, lastYear] = await page.evaluate(() => [
    new Date().getFullYear(),
    new Date(Date.now() - 400 * 86_400_000).getFullYear(),
  ])

  await page.goto(`${statisticsOf(ledger)}/habits?period=all`)
  await expect(page.getByRole('grid', { name: `Daily activity in ${thisYear}` })).toBeVisible()
  await expect(page.getByRole('grid', { name: `Daily activity in ${lastYear}` })).toBeVisible()

  // This month: one grid, the rest of the year drawn but left out
  await page.goto(`${statisticsOf(ledger)}/habits`)
  await expect(page.getByRole('grid')).toHaveCount(1)
  await expect(page.getByRole('gridcell', { name: /outside the period/ }).first()).toBeAttached()
})
