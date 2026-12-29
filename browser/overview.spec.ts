import type { Locator, Page } from '@playwright/test'
import {
  expect,
  localDaysAgo,
  test,
  type Account,
  type Category,
  type Core,
  type Ledger,
} from './fixtures.ts'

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
  // The balance panel's figure is the widget's own converted total
  await expect(panelFigure).toHaveText((await headline.textContent())!)
  await rows.nth(1).click()
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(headline).toHaveText(/^US\$[\d,]+\.\d\d$/)
  await expect(rows.nth(0)).toContainText('≈ US$')
  await expect(rows.nth(1)).not.toContainText('≈')
  await expect(panelFigure).toHaveText((await headline.textContent())!)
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
test('each row announces its share of the converted total', async ({ page, ledger }) => {
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 100 },
      { currency: 'USD', total: 25 },
    ],
    converted: {
      currency: 'EUR',
      total: 123.07,
      coveredCurrencies: ['EUR', 'USD'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: 1, total: 100, share: 0.8125 },
        { currency: 'USD', rate: 0.9228, total: 23.07, share: 0.1875 },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const rows = page.getByRole('region', { name: 'Total balance' }).getByRole('button')

  await expect(rows.nth(0)).toContainText('81% of the total')
  await expect(rows.nth(1)).toContainText('19% of the total')
  // The share is on every row in sight too, not only the bar's length, with nothing to hover
  await expect(rows.nth(0).getByText('81%', { exact: true })).toBeVisible()
  await expect(rows.nth(1).getByText('1 € = 1.08 · 19%', { exact: true })).toBeVisible()
  await expect(rows.nth(1)).toContainText('≈ €23.07')
})

// Against a net total a share runs past 100% or turns negative, so the rows keep only the rate
test('with a debt beside savings the rows show no share', async ({ page, ledger }) => {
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

  await expect(rows.nth(1)).toContainText('≈ −€23.07')
  await expect(rows.nth(1).getByText('1 € = 1.08', { exact: true }).first()).toBeVisible()
  await expect(rows.nth(0)).not.toContainText('%')
  await expect(rows.nth(1)).not.toContainText('%')
})

test('on a narrow phone a seven-digit amount keeps its width beside its code, and a sliver of a share reads <1%', async ({
  page,
  ledger,
}) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await fixTotals(page, {
    byCurrency: [
      { currency: 'EUR', total: 12400 },
      { currency: 'RUB', total: 1000000 },
      { currency: 'GEL', total: 150 },
    ],
    converted: {
      currency: 'EUR',
      total: 23594.15,
      coveredCurrencies: ['EUR', 'RUB', 'GEL'],
      ratesAsOf: '2026-12-01',
      byCurrency: [
        { currency: 'EUR', rate: 1, total: 12400, share: 0.5256 },
        { currency: 'RUB', rate: 0.011143, total: 11143.3, share: 0.4723 },
        { currency: 'GEL', rate: 0.338983, total: 50.85, share: 0.0021 },
      ],
    },
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const rows = page.getByRole('region', { name: 'Total balance' }).getByRole('button')

  const rub = rows.nth(1)
  const amount = rub.getByText(/^RUB\s1,000,000\.00$/)
  // The line in sight; a screen reader's sentence repeats the rate alone
  const detail = rub.getByText(/^1 € = 89\.74 · /)
  await expect(amount).toBeVisible()
  const amountBox = (await amount.boundingBox())!
  const detailBox = (await detail.boundingBox())!
  const rowBox = (await rub.boundingBox())!
  // Side by side, never over each other, and the amount whole inside its row
  expect(detailBox.x + detailBox.width).toBeLessThanOrEqual(amountBox.x)
  expect(amountBox.x + amountBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width)

  await expect(rows.nth(2).getByText('1 € = 2.95 · <1%', { exact: true })).toBeVisible()
  await expect(rows.nth(2)).toContainText('<1% of the total')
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
  // The dollars spent nothing this month, so nothing was converted
  await expect(card).not.toContainText('Converted to')

  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Expenses by month' }) })
  await expect(panel.locator('canvas')).toHaveCount(1)

  // The card follows the currency the balance widget picks, the euros converted into it at today's rates
  await page.getByRole('region', { name: 'Total balance' }).getByRole('button').nth(1).click()
  await expect(card.getByRole('button', { name: 'Converted to USD' })).toBeVisible()
  await expect(card).toContainText(/\+US\$[\d,]+\.\d\d/)
  await expect(card).not.toContainText('+US$0.00')
  await expect(card).not.toContainText('not included')
  // The panel too: the euros' expense, converted, where the dollars alone spent nothing
  await expect(panel.locator('canvas')).toHaveCount(1)
  await expect(panel.getByRole('button', { name: 'Converted to USD' })).toBeVisible()
  await expect(panelOf(page, 'Balance').getByRole('button', { name: 'Converted to USD' })).toBeVisible()
  await expect(panel).not.toContainText('No expenses over the past year.')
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

// A euro expense on Groceries and a dollar one on Diner this month, so the month holds two currencies
async function seedTwoCurrencies(page: Page, core: Core, ledger: Ledger) {
  const { workspace, account, expenseRoot } = ledger
  const dollars = await core.post<Account>(`/workspaces/${workspace.id}/accounts`, {
    name: 'Dollars',
    currency: 'USD',
  })
  const now = await localDaysAgo(page, 0)
  const categories = `/workspaces/${workspace.id}/categories`
  const groceries = await core.post<Category>(categories, { name: 'Groceries', parentId: expenseRoot.id })
  const diner = await core.post<Category>(categories, { name: 'Diner', parentId: expenseRoot.id })
  const operations = `/workspaces/${workspace.id}/operations`
  await core.post(operations, { amount: 100, kind: 'INCOME', accountId: account.id, occurredAt: now })
  await core.post(operations, {
    amount: 12.5,
    kind: 'EXPENSE',
    accountId: account.id,
    categoryId: groceries.id,
    occurredAt: now,
  })
  await core.post(operations, {
    amount: 5,
    kind: 'EXPENSE',
    accountId: dollars.id,
    categoryId: diner.id,
    occurredAt: now,
  })
  return { diner }
}

// Core's answer for the overview's year of months, its last bucket — this month — rewritten
type Figure = {
  byCurrency: { currency: string; total: number }[]
  converted: { coveredCurrencies: string[] } | null
}

async function rewriteMonth(page: Page, rewrite: (month: { income: Figure; expense: Figure }) => void) {
  await page.route('**/statistics/cashflow*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (new URL(route.request().url()).searchParams.get('granularity') === 'MONTH')
      rewrite(body.buckets.at(-1))
    await route.fulfill({ response, json: body })
  })
}

type Bucket = { balance?: Figure; income?: Figure; expense?: Figure; net?: Figure }

// Every bucket of Core's answers on a path rewritten, the history and the window alike
async function rewriteBuckets(page: Page, path: string, rewrite: (bucket: Bucket) => void) {
  await page.route(path, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.buckets.forEach(rewrite)
    await route.fulfill({ response, json: body })
  })
}

const expenseRows = (card: Locator) =>
  card.getByRole('list', { name: 'Expenses by category' }).getByRole('listitem')

test("this month's card and the expense breakdown convert every currency into the display one", async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  // Today's balances give the dollars no rate: the popup must read the card's own figures, not them
  await page.route('**/statistics/balances/currencies*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    for (const row of body.totals.converted?.byCurrency ?? []) if (row.currency === 'USD') row.rate = null
    await route.fulfill({ response, json: body })
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  // The dollars' five converted at today's rate, so only their shape is fixed
  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('+€100.00')
  await expect(card).toContainText(/−€[\d,]+\.\d\d/)
  await expect(card).not.toContainText('−€12.50')
  await expect(expenseRows(card)).toHaveCount(2)
  await expect(expenseRows(card).filter({ hasText: 'Diner' })).toHaveText(/€[\d,]+\.\d\d/)

  const breakdown = page.locator('section', { has: page.getByRole('heading', { name: 'Expense breakdown' }) })
  await expect(expenseRows(breakdown)).toHaveCount(2)
  await expect(breakdown.getByRole('button', { name: 'Converted to EUR' })).toBeVisible()
  await expect(page.getByText(/not included|Conversion unavailable/)).toHaveCount(0)

  // The line opens on what was converted: the dollars, at the rate the month's figures used, and its date
  await card.getByRole('button', { name: 'Converted to EUR' }).click()
  const rates = page.getByRole('dialog')
  await expect(rates).toContainText('Each day converts at its own rate')
  await expect(rates.getByRole('term')).toHaveText(['USD'])
  await expect(rates.getByRole('definition')).toHaveText([/^1 € = [\d.,]+$/])
  await expect(rates).toContainText(/Rates as of \D*\d/)
})

test("this month's card names a currency its figures leave out, and drops a row with nothing converted", async ({
  page,
  core,
  ledger,
}) => {
  const { diner } = await seedTwoCurrencies(page, core, ledger)
  await rewriteMonth(page, (month) => {
    month.expense.converted!.coveredCurrencies = ['EUR']
  })
  await page.route('**/statistics/categories/top*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (body.kind === 'EXPENSE') {
      body.total.converted.coveredCurrencies = ['EUR']
      for (const row of body.rows) if (row.categoryId === diner.id) row.total.converted = null
    }
    await route.fulfill({ response, json: body })
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('USD not included: no rate')
  await expect(expenseRows(card)).toHaveCount(1)
  await expect(expenseRows(card)).toHaveText(/Groceries.*€12\.50/)

  const breakdown = page.locator('section', { has: page.getByRole('heading', { name: 'Expense breakdown' }) })
  await expect(breakdown).toContainText('USD not included: no rate')
  await expect(expenseRows(breakdown)).toHaveCount(1)
})

test("with nothing converted this month's card shows the display currency's own accounts", async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  await rewriteMonth(page, (month) => {
    month.income.converted = null
    month.expense.converted = null
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('+€100.00')
  await expect(card).toContainText('−€12.50')
  await expect(card).toContainText('Conversion unavailable · EUR accounts only')
  await expect(card).not.toContainText('Converted to')
})

test("picking another currency never shows the last one's figures under its symbol", async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  // The dollars' answers held back until released, so what shows while they load can be seen
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/statistics/cashflow*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('targetCurrency') === 'USD') await held
    await route.continue()
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('+€100.00')

  await page.getByRole('region', { name: 'Total balance' }).getByRole('button').nth(1).click()
  await expect(card.getByText('—', { exact: true })).toHaveCount(2)
  await expect(card).not.toContainText('US$100.00')

  release()
  await expect(card).toContainText(/\+US\$[\d,]+\.\d\d/)
})

test('a quiet currency without a rate is not named as left out', async ({ page, core, ledger }) => {
  await seedTwoCurrencies(page, core, ledger)
  // A third currency held with nothing this month, which Core could not convert even at zero
  await rewriteMonth(page, (month) => {
    for (const figure of [month.income, month.expense]) figure.byCurrency.push({ currency: 'XAF', total: 0 })
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  const card = page.getByRole('region', { name: 'This month' })
  await expect(card).toContainText('+€100.00')
  await expect(card).not.toContainText('not included')
})

test('with nothing converted the top categories are ranked in the display currency alone', async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  await page.route('**/statistics/categories/top*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    for (const figure of [body.total, body.other, ...body.rows.map((row: { total: object }) => row.total)])
      figure.converted = null
    await route.fulfill({ response, json: body })
  })
  // Core ranks unconverted rows across currencies, so the list asks for the euros' own ranking
  const own = page.waitForRequest(
    (request) =>
      request.url().includes('/statistics/categories/top') &&
      new URL(request.url()).searchParams.get('currency') === 'EUR',
  )
  await page.goto(`/w/${ledger.workspace.id}`)
  await own

  const card = page.getByRole('region', { name: 'This month' })
  await expect(expenseRows(card)).toHaveCount(1)
  await expect(expenseRows(card)).toHaveText(/Groceries.*€12\.50/)
  const breakdown = page.locator('section', { has: page.getByRole('heading', { name: 'Expense breakdown' }) })
  await expect(breakdown).toContainText('Conversion unavailable · EUR accounts only')
})

test('a month with nothing in it says nothing about conversion', async ({ page, ledger }) => {
  await page.goto(`/w/${ledger.workspace.id}`)

  // Core answers an empty figure with nothing converted, which is not conversion failing
  await expect(page.getByRole('region', { name: 'This month' })).toContainText('No expenses this month')
  await expect(page.getByText(/Conversion unavailable|not included/)).toHaveCount(0)
})

const panelOf = (page: Page, heading: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: heading, exact: true }) })

test('the balance and expenses panels name a currency their periods leave out', async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  const narrow = (figure?: Figure) => {
    if (figure?.converted) figure.converted.coveredCurrencies = ['EUR']
  }
  await rewriteBuckets(page, '**/statistics/balances/series*', (bucket) => narrow(bucket.balance))
  await rewriteBuckets(page, '**/statistics/cashflow*', (bucket) => narrow(bucket.expense))
  await page.goto(`/w/${ledger.workspace.id}`)

  const partly = 'Partly converted: USD not included in some periods'
  await expect(panelOf(page, 'Balance')).toContainText(partly)
  await expect(panelOf(page, 'Balance').locator('canvas')).toHaveCount(1)
  await expect(panelOf(page, 'Expenses by month')).toContainText(partly)
  await expect(panelOf(page, 'Expenses by month').locator('canvas')).toHaveCount(1)
})

test("with nothing converted the balance and expenses panels show the display currency's own accounts", async ({
  page,
  core,
  ledger,
}) => {
  await seedTwoCurrencies(page, core, ledger)
  const unconvert = (bucket: Bucket) => {
    for (const figure of [bucket.balance, bucket.income, bucket.expense, bucket.net]) {
      if (figure) figure.converted = null
    }
  }
  await rewriteBuckets(page, '**/statistics/balances/series*', unconvert)
  await rewriteBuckets(page, '**/statistics/cashflow*', unconvert)
  await page.goto(`/w/${ledger.workspace.id}`)

  const unavailable = 'Conversion unavailable · EUR accounts only'
  await expect(panelOf(page, 'Balance')).toContainText(unavailable)
  await expect(panelOf(page, 'Balance').locator('canvas')).toHaveCount(1)
  await expect(panelOf(page, 'Expenses by month')).toContainText(unavailable)
  await expect(panelOf(page, 'Expenses by month').locator('canvas')).toHaveCount(1)
  await expect(panelOf(page, 'Balance')).not.toContainText('Converted to')
  await expect(panelOf(page, 'Expenses by month')).not.toContainText('Converted to')
})
