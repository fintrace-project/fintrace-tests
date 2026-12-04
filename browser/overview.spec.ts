import type { Page } from '@playwright/test'
import { expect, localDaysAgo, test, type Category } from './fixtures.ts'

test('the overview totals the balances per currency, and an expense moves its currency only', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account, expenseRoot } = ledger
  const accounts = `/workspaces/${workspace.id}/accounts`
  await core.post(accounts, { name: 'Savings', currency: 'EUR', initialBalance: 40 })
  await core.post(accounts, { name: 'Dollars', currency: 'USD', initialBalance: 25 })
  const groceries = await core.post<Category>(`/workspaces/${workspace.id}/categories`, {
    name: 'Groceries',
    parentId: expenseRoot.id,
  })

  await page.goto(`/w/${workspace.id}`)
  const widget = page.getByRole('region', { name: 'Total balance' })
  const headline = widget.locator('p').first()
  const rows = widget.getByRole('button')
  // Wallet's 0 and Savings' 40 summed by Core, one row per currency in Core's order
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('€40.00')
  await expect(rows.nth(1)).toContainText('US$25.00')

  // The workspace's own currency is the display one until a row is picked; the headline is everything converted
  // into it at today's rates, so only its shape is fixed, and the balance chart beside it follows the pick
  const panelFigure = page
    .locator('section', { has: page.getByRole('heading', { name: 'Balance', exact: true }) })
    .locator('p')
    .first()
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true')
  await expect(headline).toHaveText(/^€[\d,]+\.\d\d$/)
  await expect(widget).not.toContainText('Covers')
  await expect(widget.locator('footer')).toHaveText(/^Rates as of \D*\d.*\d{4}$/)
  await expect(rows.nth(1)).toContainText('≈ €')
  await expect(rows.nth(0)).not.toContainText('≈')
  await expect(rows.nth(0)).not.toContainText('display currency')
  await expect(panelFigure).toHaveText('€40.00')
  await rows.nth(1).click()
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(headline).toHaveText(/^US\$[\d,]+\.\d\d$/)
  await expect(rows.nth(0)).toContainText('≈ US$')
  await expect(rows.nth(1)).not.toContainText('≈')
  await expect(panelFigure).toHaveText('US$25.00')
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'false')

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('25')
  await dialog.getByRole('button', { name: groceries.name }).click()
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()

  // Back by the app's own link, not a reload: the write must have refreshed the cached totals, and the euros, now
  // worth less than the dollars, sort below them
  await page.getByRole('link', { name: 'Overview' }).first().click()
  await expect(rows.nth(0)).toContainText('US$25.00')
  await expect(rows.nth(1)).toContainText('€15.00')
})

// Core's currency totals replaced by a fixed answer, so a missing rate or a provider down can be shown on demand
async function fixTotals(page: Page, totals: object) {
  await page.route('**/statistics/balances/currencies*', (route) =>
    route.fulfill({ json: { asOf: '2026-12-01', totals } }),
  )
}

const EUR_40_USD_25 = [
  { currency: 'EUR', total: 40 },
  { currency: 'USD', total: 25 },
]

test('a currency without a rate is named as not included', async ({ page, ledger }) => {
  await fixTotals(page, {
    byCurrency: EUR_40_USD_25,
    converted: {
      currency: 'EUR',
      total: 40,
      coveredCurrencies: ['EUR'],
      ratesAsOf: '2026-12-01',
      byCurrency: [{ currency: 'EUR', rate: 1, total: 40, share: 1 }],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const widget = page.getByRole('region', { name: 'Total balance' })
  const usd = widget.getByRole('button').nth(1)

  await expect(widget.locator('p').first()).toHaveText('€40.00')
  await expect(widget).toContainText('USD not included')
  await expect(usd).toContainText('US$25.00')
  await expect(usd).not.toContainText('≈')
  await expect(usd).not.toContainText('%')
})

test("with no conversion the headline is the picked currency's own total", async ({ page, ledger }) => {
  await fixTotals(page, { byCurrency: EUR_40_USD_25, converted: null })
  await page.goto(`/w/${ledger.workspace.id}`)
  const widget = page.getByRole('region', { name: 'Total balance' })

  await expect(widget.locator('p').first()).toHaveText('€40.00')
  await expect(widget).toContainText('Conversion unavailable')
  await expect(widget.locator('footer')).toHaveCount(0)
  await expect(widget.getByRole('button').nth(1)).not.toContainText('≈')
})

// Core gives no share when the converted total is zero (§11.4), and the rows show none rather than a 0% or NaN
test('with a zero total the rows show no share', async ({ page, ledger }) => {
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 0 },
      { currency: 'USD', total: 0 },
    ],
    converted: {
      currency: 'EUR',
      total: 0,
      coveredCurrencies: ['EUR', 'USD'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: null, total: 0, share: null },
        { currency: 'USD', rate: null, total: 0, share: null },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const widget = page.getByRole('region', { name: 'Total balance' })

  await expect(widget.locator('p').first()).toHaveText('€0.00')
  await expect(widget.getByRole('button').nth(1)).toContainText('≈ €0.00')
  await expect(widget.getByRole('button').nth(0)).not.toContainText('%')
  await expect(widget.getByRole('button').nth(1)).not.toContainText('%')
})

// The share is drawn as the row's bar; its figure is there for a screen reader, never shown
test('each row announces its share of the converted total, a negative one signed', async ({ page, ledger }) => {
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 100 },
      { currency: 'USD', total: -25 },
    ],
    converted: {
      currency: 'EUR',
      total: 76.93,
      coveredCurrencies: ['EUR', 'USD'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: 1, total: 100, share: 1.2999 },
        { currency: 'USD', rate: 0.9228, total: -23.07, share: -0.2999 },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const rows = page.getByRole('region', { name: 'Total balance' }).getByRole('button')

  await expect(rows.nth(0)).toContainText('130% of the total')
  await expect(rows.nth(1)).toContainText('−30% of the total')
  await expect(rows.nth(1)).toContainText('≈ −€23.07')
  await expect(rows.nth(1)).toContainText('1 € = 1.08')
})

test('the rows are ordered by their share, largest first, a currency without a rate last', async ({
  page,
  ledger,
}) => {
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 10 },
      { currency: 'GBP', total: 5 },
      { currency: 'USD', total: 100 },
    ],
    converted: {
      currency: 'EUR',
      total: 102.28,
      coveredCurrencies: ['EUR', 'USD'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: 1, total: 10, share: 0.0978 },
        { currency: 'USD', rate: 0.9228, total: 92.28, share: 0.9022 },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const rows = page.getByRole('region', { name: 'Total balance' }).getByRole('button')

  await expect(rows.nth(0)).toContainText('US$100.00')
  await expect(rows.nth(1)).toContainText('€10.00')
  await expect(rows.nth(2)).toContainText('£5.00')
})

// Every rate reads as what one unit of the target is worth in the row's currency, small or large alike
test("each rate shows one unit of the target in the row's currency", async ({ page, ledger }) => {
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 100 },
      { currency: 'RSD', total: 1000 },
    ],
    converted: {
      currency: 'EUR',
      total: 108.5,
      coveredCurrencies: ['EUR', 'RSD'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: 1, total: 100, share: 0.9217 },
        { currency: 'RSD', rate: 0.0085, total: 8.5, share: 0.0783 },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const rows = page.getByRole('region', { name: 'Total balance' }).getByRole('button')

  await expect(rows.nth(1)).toContainText('1 € = 117.65')
  await expect(rows.nth(1)).not.toContainText('×')
  // The target's own row has no rate to show
  await expect(rows.nth(0)).not.toContainText('=')
})

test("this month's card and the expenses panel show the month, in the display currency", async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account } = ledger
  const operations = `/workspaces/${workspace.id}/operations`
  await core.post(`/workspaces/${workspace.id}/accounts`, {
    name: 'Dollars',
    currency: 'USD',
    initialBalance: 25,
  })
  const now = await localDaysAgo(page, 0)
  await core.post(operations, { amount: 100, kind: 'INCOME', accountId: account.id, occurredAt: now })
  await core.post(operations, { amount: 12.5, kind: 'EXPENSE', accountId: account.id, occurredAt: now })

  await page.goto(`/w/${workspace.id}`)
  // Core's figures for this month's bucket, signed by their side as the feeds sign an operation
  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('+€100.00')
  await expect(card).toContainText('−€12.50')

  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Expenses by month' }) })
  await expect(panel.locator('canvas')).toHaveCount(1)

  // The card follows the currency the balance widget picks; the dollars had no cashflow this month
  await page.getByRole('region', { name: 'Total balance' }).getByRole('button').nth(1).click()
  await expect(card).toContainText('+US$0.00')
  await expect(card).toContainText('−US$0.00')
  await expect(panel).toContainText('No expenses over the past year.')
})

test("this month's card ranks its top four categories, the rest as Other, and a write re-ranks them", async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account, expenseRoot } = ledger
  const now = await localDaysAgo(page, 0)
  const spend = [
    ['Rent', 50],
    ['Groceries', 40],
    ['Transport', 30],
    ['Cafes', 20],
    ['Books', 10],
  ] as const
  for (const [name, amount] of spend) {
    const category = await core.post<Category>(`/workspaces/${workspace.id}/categories`, {
      name,
      parentId: expenseRoot.id,
    })
    await core.post(`/workspaces/${workspace.id}/operations`, {
      amount,
      kind: 'EXPENSE',
      accountId: account.id,
      categoryId: category.id,
      occurredAt: now,
    })
  }

  await page.goto(`/w/${workspace.id}`)
  const card = page.getByRole('region', { name: 'This month' })
  const rows = card.getByRole('list', { name: 'Expenses by category' }).getByRole('listitem')
  // Core's four largest, then Books alone in Other
  await expect(rows).toHaveCount(5)
  await expect(rows.nth(0)).toHaveText(/Rent.*€50\.00/)
  await expect(rows.nth(3)).toHaveText(/Cafes.*€20\.00/)
  await expect(rows.nth(4)).toHaveText(/Other.*€10\.00/)
  await expect(card).toContainText('No income this month')

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('45')
  await dialog.getByRole('button', { name: 'Books' }).click()
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()

  // Back by the app's own link: the write refreshed the cached ranking, Books first and Cafes now Other
  await page.getByRole('link', { name: 'Overview' }).first().click()
  await expect(rows.nth(0)).toHaveText(/Books.*€55\.00/)
  await expect(rows.nth(4)).toHaveText(/Other.*€20\.00/)
})
