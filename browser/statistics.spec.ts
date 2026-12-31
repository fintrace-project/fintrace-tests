import type { Page } from '@playwright/test'
import { expect, localDaysAgo, pickAccounts, test, type Account, type Core, type Ledger } from './fixtures.ts'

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

  await pickAccounts(page, ['Wallet'])
  const both = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/statistics/cashflow') && url.searchParams.getAll('accountIds').length === 2
  })
  await pickAccounts(page, ['Wallet', 'Savings'])
  expect((await both).status()).toBe(200)
  // Contained: the picked accounts' initials come first
  await expect(accountsMenu(page)).toContainText('2 accounts')
  await expect(page).toHaveURL(new RegExp(`accounts=${ledger.account.id}%2C${savings.id}`))

  await pickAccounts(page, ['Wallet', 'Savings', 'Dollars'])
  await expect(accountsMenu(page)).toContainText('All accounts')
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

  // The year's totals stand beside its heading, but not over a single month
  const section = page.getByRole('region', { name: year })
  const totals = new RegExp(
    `^\\s*${year}\\s*Net\\s*€70\\.00\\s*Income\\s*\\+€100\\.00\\s*Expenses?\\s*−€30\\.00`,
  )
  await expect(section).not.toHaveText(totals)
  await page.goto(`${statisticsOf(ledger)}/cash-flow?period=year`)
  await expect(section).toHaveText(totals)
})

test("one account picked counts its transfers as income and expenses, several accounts don't", async ({
  page,
  core,
  ledger,
}) => {
  const savings = await account(core, ledger, 'Savings', 'EUR')
  await core.post(`/workspaces/${ledger.workspace.id}/transfers`, {
    occurredAt: await localDaysAgo(page, 0),
    source: { accountId: ledger.account.id, amount: 30 },
    target: { accountId: savings.id, amount: 30 },
  })
  const year = await page.evaluate(() => String(new Date().getFullYear()))
  const summary = page.getByRole('group', { name: 'Period summary' })
  const note = page.getByText('Transfers counted as income and expenses')

  // Savings alone: the transfer into it is its income
  await page.goto(`${statisticsOf(ledger)}/summary?accounts=${savings.id}`)
  await expect(summary).toContainText(/Income\s*€30\.00/)
  await expect(note).toBeVisible()
  await page.goto(`${statisticsOf(ledger)}/cash-flow?accounts=${savings.id}`)
  await expect(
    page
      .getByRole('list', { name: `Months of ${year}` })
      .getByRole('listitem')
      .first(),
  ).toHaveText(/\+€30\.00/)
  await expect(note).toBeVisible()

  // Every account: money moved between them is no income
  await page.goto(`${statisticsOf(ledger)}/summary`)
  await expect(summary).toContainText(/Income\s*€0\.00/)
  await expect(note).toHaveCount(0)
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
  await pickAccounts(page, ['Wallet', 'Dollars'])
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

  // A month of a year gone by, whose other days are left out: in January this year's are all still to come
  const month = (await localDaysAgo(page, 400)).slice(0, 7)
  await page.goto(`${statisticsOf(ledger)}/habits?period=${month}`)
  await expect(page.getByRole('grid')).toHaveCount(1)
  await expect(page.getByRole('gridcell', { name: /outside the period/ }).first()).toBeAttached()
})

const weekdaysCard = (page: Page) => page.getByRole('region', { name: 'Spending by weekday' })

test('the habits tab shows spending by weekday over the same period', async ({ page, core, ledger }) => {
  // Today and 400 days back, a weekday apart
  await operation(page, core, ledger, {
    accountId: ledger.account.id,
    amount: 10,
    kind: 'EXPENSE',
    days: 400,
  })
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 10, kind: 'EXPENSE', days: 0 })
  const first = (await localDaysAgo(page, 400)).slice(0, 10)
  const firstShown = await page.evaluate(
    (iso) =>
      new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(`${iso}T00:00`),
      ),
    first,
  )

  // All time starts at the first expense, as the heatmap's does; a figure per weekday, Monday first
  await page.goto(`${statisticsOf(ledger)}/habits?period=all`)
  const card = weekdaysCard(page)
  await expect(card).toContainText(`${firstShown} –`)
  await expect(card.locator('dt')).toHaveText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  // Core's daily mean over the same days: 20 over the 401 from the first expense to today
  await expect(card).toContainText('Avg per day €0.05')
})

// Core's weekdays rewritten: each row's average and its ratio to the daily mean, in euros alone
async function rewriteWeekdays(page: Page, rows: [number, number][]) {
  await page.route('**/statistics/weekdays*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.weekdays.forEach((row: { average: object }, index: number) => {
      const [total, ratio] = rows[index]!
      row.average = { byCurrency: [{ currency: 'EUR', total, ratio }], converted: null }
    })
    await route.fulfill({ response, json: body })
  })
}

test("the most and least expensive weekdays are named, and each weekday's figure read out", async ({
  page,
  core,
  ledger,
}) => {
  await operation(page, core, ledger, { accountId: ledger.account.id, amount: 10, kind: 'EXPENSE', days: 0 })
  await rewriteWeekdays(page, [
    [1, 0.1],
    [2, 0.2],
    [3, 0.3],
    [4, 0.4],
    [5, 0.5],
    [25, 2.5],
    [10, 1],
  ])
  await page.goto(`${statisticsOf(ledger)}/habits?period=all`)

  const card = weekdaysCard(page)
  await expect(card).toContainText('Saturday is your most expensive day: 150% more than average.')
  await expect(card).toContainText('Monday is your least expensive day: 90% less than average.')
  await expect(card.locator('dd')).toHaveText([
    '€1.00',
    '€2.00',
    '€3.00',
    '€4.00',
    '€5.00',
    '€25.00',
    '€10.00',
  ])
})

test('a period with no spending says so', async ({ page, ledger }) => {
  await page.goto(`${statisticsOf(ledger)}/habits?period=all`)
  const card = weekdaysCard(page)
  await expect(card).toContainText('No spending in this period.')
  await expect(card).not.toContainText('Avg per day')
})
