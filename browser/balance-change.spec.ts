import type { Page } from '@playwright/test'
import { expect, localDaysAgo, test, type Core, type Ledger } from './fixtures.ts'

const panelOf = (page: Page) =>
  page.locator('section', { has: page.getByRole('heading', { name: 'Balance', exact: true }) })
const pick = (page: Page, preset: string) =>
  panelOf(page).getByRole('button', { name: preset, exact: true }).click()

// 100 at 700 days back, 70 from 200 days back, 77 from 60 days back
async function seedHistory(page: Page, core: Core, { workspace, account }: Ledger): Promise<void> {
  for (const [amount, kind, days] of [
    [100, 'INCOME', 700],
    [30, 'EXPENSE', 200],
    [7, 'INCOME', 60],
  ] as const) {
    await core.post(`/workspaces/${workspace.id}/operations`, {
      amount,
      kind,
      accountId: account.id,
      occurredAt: await localDaysAgo(page, days),
    })
  }
}

test("the balance panel's change follows the span picked", async ({ page, core, ledger }) => {
  await seedHistory(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}`)
  const panel = panelOf(page)

  // A year by default
  await expect(panel).toContainText(/▼ Down €23\.00\s*−23%\s*vs /)
  await pick(page, '6M')
  await expect(panel).toContainText(/▲ Up €7\.00\s*\+10%\s*vs /)
  await pick(page, '1M')
  // Nothing moved, so nothing is said
  await expect(panel).not.toContainText('vs ')
  // From the first day's closing balance, so the first income is not growth
  await pick(page, 'All')
  await expect(panel).toContainText(/▼ Down €23\.00\s*−23%\s*since /)
})

test('a balance that started at zero shows its change without a percentage', async ({
  page,
  core,
  ledger,
}) => {
  await seedHistory(page, core, ledger)
  await page.route('**/statistics/balances/currencies*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (new URL(route.request().url()).searchParams.has('since')) {
      Object.assign(body.totals.converted, { change: 77, changeRatio: null })
    }
    await route.fulfill({ response, json: body })
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  await expect(panelOf(page)).toContainText(/▲ Up €77\.00\s*vs /)
})

test('a change over fewer currencies than the balance is not shown', async ({ page, core, ledger }) => {
  await seedHistory(page, core, ledger)
  await page.route('**/statistics/balances/currencies*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (new URL(route.request().url()).searchParams.has('since')) {
      body.totals.converted.coveredCurrencies = []
    }
    await route.fulfill({ response, json: body })
  })
  const measured = page.waitForResponse((response) => new URL(response.url()).searchParams.has('since'))
  await page.goto(`/w/${ledger.workspace.id}`)
  await measured

  await expect(panelOf(page).locator('p').first()).toHaveText('€77.00')
  await expect(panelOf(page)).not.toContainText('vs ')
})

const statisticsOf = (ledger: Ledger, tab: string) => `/w/${ledger.workspace.id}/statistics/${tab}`
const sectionOf = (page: Page, heading: string | RegExp) =>
  page.locator('section', { has: page.getByRole('heading', { name: heading }) })

// 100 at 700 days back and 30 spent today, so this month, this year and all time each fall from 100 to 70
async function seedSpentToday(page: Page, core: Core, { workspace, account }: Ledger): Promise<void> {
  const operations = `/workspaces/${workspace.id}/operations`
  for (const [amount, kind, days] of [
    [100, 'INCOME', 700],
    [30, 'EXPENSE', 0],
  ] as const) {
    await core.post(operations, {
      amount,
      kind,
      accountId: account.id,
      occurredAt: await localDaysAgo(page, days),
    })
  }
}

test('the summary heads its balance chart with the change over the period', async ({
  page,
  core,
  ledger,
}) => {
  await seedSpentToday(page, core, ledger)
  const year = await page.evaluate(() => new Date().getFullYear())
  const chart = sectionOf(page, /^Balance in EUR/)

  await page.goto(statisticsOf(ledger, 'summary'))
  await expect(chart).toContainText(/▼ Down €30\.00\s*−30%\s*vs /)
  // From the last day of the year before, though the chart is drawn by week
  await page.goto(`${statisticsOf(ledger, 'summary')}?period=${year}`)
  await expect(chart).toContainText(new RegExp(`▼ Down €30\\.00\\s*−30%\\s*vs 31 Dec ${year - 1}`))
  await page.goto(`${statisticsOf(ledger, 'summary')}?period=all`)
  await expect(chart).toContainText(/▼ Down €30\.00\s*−30%\s*since /)
})

test('the accounts tab shows the change of each account and currency', async ({ page, core, ledger }) => {
  await seedSpentToday(page, core, ledger)
  const { id } = await core.post<{ id: string }>(`/workspaces/${ledger.workspace.id}/accounts`, {
    name: 'Dollars',
    currency: 'USD',
  })
  await core.post(`/workspaces/${ledger.workspace.id}/operations`, {
    amount: 50,
    kind: 'INCOME',
    accountId: id,
    occurredAt: await localDaysAgo(page, 0),
  })

  await page.goto(statisticsOf(ledger, 'accounts'))
  const byAccount = sectionOf(page, 'By account')
  await expect(byAccount).toContainText('Changes are vs ')
  const account = (name: string) => byAccount.getByRole('listitem').filter({ hasText: name })
  await expect(account('Wallet')).toContainText(/Down €30\.00\s*−30%/)
  // Nothing to be a percentage of
  await expect(account('Dollars')).toContainText(/▲ Up US\$50\.00$/)

  const currencies = sectionOf(page, 'By currency').getByRole('listitem')
  await expect(currencies.filter({ hasText: 'EUR' })).toContainText(/Down €30\.00\s*−30%/)
  await expect(currencies.filter({ hasText: 'USD' })).toContainText('Up US$50.00')
  // One line for the change or none, every card is as tall
  const heights = await currencies.evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().height),
  )
  expect(new Set(heights).size).toBe(1)
})

test("the account page shows the last 30 days' net, as the account's card", async ({
  page,
  core,
  ledger,
}) => {
  await seedSpentToday(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}/accounts/${ledger.account.id}`)

  await expect(page.locator('header').filter({ hasText: 'Wallet' })).toContainText(
    /€70\.00\s*▼ Down €30\.00 in 30 days/,
  )
})
