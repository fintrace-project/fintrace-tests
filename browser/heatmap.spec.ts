import type { Page } from '@playwright/test'
import { expect, localDaysAgo, test, type Core, type Ledger } from './fixtures.ts'

// Today a lunch and a salary, two days back a dinner, and a year and more back a bill, so last year is offered
async function seedDays(page: Page, core: Core, { workspace, account }: Ledger) {
  const operations = `/workspaces/${workspace.id}/operations`
  const at = (days: number) => localDaysAgo(page, days)
  await core.post(operations, {
    amount: 12.5,
    kind: 'EXPENSE',
    accountId: account.id,
    occurredAt: await at(0),
    comment: 'lunch',
  })
  await core.post(operations, { amount: 100, kind: 'INCOME', accountId: account.id, occurredAt: await at(0) })
  await core.post(operations, {
    amount: 30,
    kind: 'EXPENSE',
    accountId: account.id,
    occurredAt: await at(2),
    comment: 'dinner',
  })
  await core.post(operations, {
    amount: 5,
    kind: 'EXPENSE',
    accountId: account.id,
    occurredAt: await at(400),
  })
}

test("the heatmap shows the period's figures and the selected day's", async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })

  // Core's totals over the last twelve months: the lunch and the dinner, the bill being older; euros alone, so
  // nothing converted
  await expect(card).toContainText('€42.50')
  await expect(card).toContainText(/· EUR accounts/)
  await expect(card).not.toContainText('Converted to')
  await expect(card.getByRole('gridcell', { selected: true })).toHaveCount(1)
  // Each of the day's figures a label and its value, apart on a phone
  await expect(card).toContainText(/Spent\s*−€12\.50/)
  await expect(card).toContainText(/Income\s*\+€100\.00/)
  await expect(card).toContainText('2 transactions')
  // Core's expenseRatio: 42.50 of 100 income
  await expect(card).toContainText('43% of income')

  const modes = card.getByRole('group', { name: 'Show' })
  // The salary alone, with no share: income is what the shares are of
  await modes.getByRole('button', { name: 'Income' }).click()
  await expect(card).toContainText(/€100\.00\s*income/)
  await expect(card).not.toContainText('of income')
  await expect(card.getByRole('gridcell', { name: /€100\.00 income/ })).toHaveCount(1)
  await modes.getByRole('button', { name: 'Net flow' }).click()
  await expect(card).toContainText('€57.50')
  // Core's netRatio, 0.575, as the share saved
  await expect(card).toContainText('58% of income saved')

  // The arrows walk the grid: up is the day before, sideways a week
  await card.getByRole('gridcell', { selected: true }).focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(card).toContainText(/Spent\s*−€30\.00/)
  await expect(card.getByRole('gridcell', { selected: true })).toBeFocused()
})

test("the selected day is set against its weekday's average", async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })
  const selected = card.getByRole('gridcell', { selected: true })

  // Today's lunch the only spending on its weekday in the last twelve months: far above that weekday's average, whose
  // exact figure turns on how many of that weekday the window holds
  await expect(card.locator('b', { hasText: /^\+[\d,]+%$/ })).toHaveClass(/text-negative/)
  await expect(card).toContainText(/\+[\d,]+% vs your average \w+/)

  // A day with nothing spent gets no line, its figures saying so already; each checked once Core has answered for it
  const noLineOn = async (days: number, ...keys: string[]) => {
    const day = (await localDaysAgo(page, days)).slice(0, 10)
    const answered = page.waitForResponse(
      (response) => response.url().includes('/statistics/weekdays?') && response.url().includes(`day=${day}`),
    )
    for (const key of keys) await page.keyboard.press(key)
    await answered
    await expect(card).not.toContainText('vs your average')
  }
  await selected.focus()
  // A week back, the same weekday, its average above nothing
  await noLineOn(7, 'ArrowLeft')
  // Yesterday, whose weekday spent nothing all year, so has no average to be set against
  await noLineOn(1, 'ArrowRight', 'ArrowUp')
})

// Core's selected day against its weekday's average, its ratio rewritten
async function rewriteDayRatio(page: Page, ratio: number) {
  await page.route('**/statistics/weekdays*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    const expense = body.day?.expense
    if (expense) {
      for (const amount of expense.byCurrency) amount.ratio = ratio
      if (expense.converted) expense.converted.ratio = ratio
    }
    await route.fulfill({ response, json: body })
  })
}

test("a day below its weekday's average reads as a fall, and one at it as the same", async ({
  page,
  core,
  ledger,
}) => {
  await seedDays(page, core, ledger)
  await rewriteDayRatio(page, 0.51)
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })

  await expect(card).toContainText(/−49% vs your average \w+/)
  await expect(card.locator('b', { hasText: '−49%' })).toHaveClass(/text-positive/)

  // A difference under half a percent rounds to none
  await page.unrouteAll()
  await rewriteDayRatio(page, 1.004)
  await page.reload()
  await expect(card).toContainText(/Same as your average \w+/)
})

test('a year with operations is offered and shown whole', async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  const lastYear = await page.evaluate(() => new Date(Date.now() - 400 * 86_400_000).getFullYear())
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })

  // On a phone the periods are the row of chips above the grid
  const year = card
    .getByRole('group', { name: 'Period' })
    .getByRole('button', { name: String(lastYear) })
    .first()
  await year.click()
  await expect(year).toHaveAttribute('aria-pressed', 'true')
  await expect(card).toContainText(`1 Jan ${lastYear}`)
})

test("opening the feed on a day shows that day's operations alone", async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })
  await expect(card).toContainText(/Spent\s*−€12\.50/)

  await card.getByRole('link', { name: 'Open in feed →' }).click()
  await expect(page).toHaveURL(/\/operations\?day=\d{4}-\d{2}-\d{2}$/)
  await expect(page.getByText(/^Income and expenses on /)).toBeVisible()
  await expect(page.getByText('lunch')).toBeVisible()
  await expect(page.getByText('dinner')).toHaveCount(0)

  await page.getByRole('button', { name: 'Show every day' }).click()
  await expect(page.getByText('dinner')).toBeVisible()
})

// A dollar account with a dollar lunch today beside the euro days, so the heatmap holds two currencies
async function seedDollars(page: Page, core: Core, { workspace }: Ledger) {
  const dollars = await core.post<{ id: string }>(`/workspaces/${workspace.id}/accounts`, {
    name: 'Dollars',
    currency: 'USD',
  })
  await core.post(`/workspaces/${workspace.id}/operations`, {
    amount: 5,
    kind: 'EXPENSE',
    accountId: dollars.id,
    occurredAt: await localDaysAgo(page, 0),
  })
}

type Figure = { converted: { coveredCurrencies: string[]; total?: number } | null }
type Figures = { start: string; income: Figure; expense: Figure; net: Figure }

// Core's daily cashflow, the heatmap's, rewritten: its days and its period's totals
async function rewriteDays(
  page: Page,
  rewrite: (days: Figures[], totals: Figures & { perDay: Figures }) => void,
) {
  await page.route('**/statistics/cashflow*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (new URL(route.request().url()).searchParams.get('granularity') === 'DAY')
      rewrite(body.buckets, body.totals)
    await route.fulfill({ response, json: body })
  })
}

test('with a second currency the heatmap converts it, counts every operation and hides the share of income', async ({
  page,
  core,
  ledger,
}) => {
  await seedDays(page, core, ledger)
  await seedDollars(page, core, ledger)
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })

  // The dollars' five converted at today's rate, so only the shape is fixed
  await expect(card.getByRole('button', { name: 'Converted to EUR' })).toBeVisible()
  await expect(card).not.toContainText('EUR accounts')
  await expect(card).toContainText(/Spent\s*−€[\d,]+\.\d\d/)
  await expect(card).not.toContainText(/Spent\s*−€12\.50/)
  await expect(card).toContainText('3 transactions')
  await expect(card).not.toContainText('of income')
  await expect(card).not.toContainText(/not included|Partly converted|Conversion unavailable/)
})

test('the heatmap names a currency some day leaves out', async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  await seedDollars(page, core, ledger)
  await rewriteDays(page, (days) => {
    const expense = days.at(-1)!.expense.converted
    if (expense) expense.coveredCurrencies = ['EUR']
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  const card = page.getByRole('region', { name: 'Daily spending' })
  await expect(card).toContainText('Partly converted: USD not included in some periods')
  await expect(card).toContainText('Transactions are counted in every currency.')
})

test('a day whose spending was not converted is no no-spend day', async ({ page, core, ledger }) => {
  await seedDays(page, core, ledger)
  // Yesterday's only spending in dollars
  const dollars = await core.post<{ id: string }>(`/workspaces/${ledger.workspace.id}/accounts`, {
    name: 'Dollars',
    currency: 'USD',
  })
  const yesterday = await localDaysAgo(page, 1)
  await core.post(`/workspaces/${ledger.workspace.id}/operations`, {
    amount: 5,
    kind: 'EXPENSE',
    accountId: dollars.id,
    occurredAt: yesterday,
  })
  await page.goto(`/w/${ledger.workspace.id}`)
  const card = page.getByRole('region', { name: 'Daily spending' })
  const noSpendDays = card.locator('dl > div').filter({ hasText: 'No-spend days' }).locator('dd')
  await expect(card.getByRole('button', { name: 'Converted to EUR' })).toBeVisible()
  const counted = await noSpendDays.textContent()

  // The same day with the dollars left out: it spent nothing that converted, but it did spend
  await rewriteDays(page, (days) => {
    const day = days.find((each) => each.start === yesterday.slice(0, 10))!
    day.expense.converted = { ...day.expense.converted!, total: 0, coveredCurrencies: ['EUR'] }
  })
  await page.reload()
  await expect(card).toContainText('Partly converted: USD not included in some periods')
  await expect(noSpendDays).toHaveText(counted!)
})

test("with nothing converted the heatmap shows the display currency's own accounts", async ({
  page,
  core,
  ledger,
}) => {
  await seedDays(page, core, ledger)
  await seedDollars(page, core, ledger)
  await rewriteDays(page, (days, totals) => {
    for (const figures of [...days, totals, totals.perDay]) {
      figures.income.converted = figures.expense.converted = figures.net.converted = null
    }
  })
  await page.goto(`/w/${ledger.workspace.id}`)

  const card = page.getByRole('region', { name: 'Daily spending' })
  await expect(card).toContainText('Conversion unavailable · EUR accounts only')
  await expect(card).toContainText(/· EUR accounts/)
  await expect(card).not.toContainText('Converted to')
  await expect(card).toContainText('€42.50')
  await expect(card).toContainText('2 transactions')
  await expect(card).toContainText('43% of income')
})
