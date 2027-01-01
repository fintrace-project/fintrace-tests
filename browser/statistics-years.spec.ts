import type { Page } from '@playwright/test'
import { expect, localDaysAgo, pickAccounts, test, type Core, type Ledger } from './fixtures.ts'

// An income 700 days back and an expense 200 days back, so the history spans two or three calendar years
async function seedHistory(page: Page, core: Core, { workspace, account }: Ledger): Promise<void> {
  const operations = `/workspaces/${workspace.id}/operations`
  await core.post(operations, {
    amount: 100,
    kind: 'INCOME',
    accountId: account.id,
    occurredAt: await localDaysAgo(page, 700),
  })
  await core.post(operations, {
    amount: 30,
    kind: 'EXPENSE',
    accountId: account.id,
    occurredAt: await localDaysAgo(page, 200),
  })
}

// The calendar years from the first operation's to this one, in the browser's zone
async function yearsSpanned(page: Page): Promise<{ first: number; current: number }> {
  return page.evaluate(() => {
    const current = new Date().getFullYear()
    return { first: new Date(Date.now() - 700 * 86_400_000).getFullYear(), current }
  })
}

const summaryOf = (ledger: Ledger) => `/w/${ledger.workspace.id}/statistics/summary`
// The canvas says nothing to a screen reader; the panel's hidden year buttons do
const yearButtons = (page: Page) => page.getByRole('group', { name: 'Years' }).getByRole('button')

test('a bar per year with its change and end, a year picked fills the card', async ({
  page,
  core,
  ledger,
}) => {
  await seedHistory(page, core, ledger)
  const { first, current } = await yearsSpanned(page)

  await page.goto(summaryOf(ledger))
  await expect(page.getByRole('heading', { name: 'Balance by year' })).toBeVisible()
  await expect(yearButtons(page)).toHaveCount(current - first + 1)
  await expect(yearButtons(page).last()).toHaveAccessibleName(new RegExp(`^${current}: `))

  // The filter's year: this month's by default
  await expect(page.getByRole('region', { name: `${current} · so far` })).toBeVisible()
  await expect(page.getByText(new RegExp(` today · .+ in ${current}$`))).toBeVisible()

  // A screen reader's press: the buttons are visually hidden, a 1 px box a pointer cannot aim at
  await yearButtons(page).first().focus()
  await page.keyboard.press('Enter')
  // A year picked is the filter's period
  await expect(page).toHaveURL(new RegExp(`period=${first}`))
  await expect(yearButtons(page).first()).toHaveAttribute('aria-pressed', 'true')
  const card = page.getByRole('region', { name: `${first} · full year` })
  await expect(card).toBeVisible()
  // The first year starts at the first day's closing balance, the income itself
  await expect(card.getByText('Start', { exact: true })).toBeVisible()
  // Exact: "Saved of income" holds the word too
  await expect(card.getByText('Income', { exact: true })).toBeVisible()
  // The line above the bars follows the year, its balance still today's
  await expect(page.getByText(new RegExp(`^€70 today · .+ in ${first}$`))).toBeVisible()
})

test('all time picks no bar, and the card covers the whole history', async ({ page, core, ledger }) => {
  await seedHistory(page, core, ledger)
  const { first, current } = await yearsSpanned(page)

  await page.goto(`${summaryOf(ledger)}?period=all`)
  await expect(yearButtons(page)).toHaveCount(current - first + 1)
  for (const button of await yearButtons(page).all()) {
    await expect(button).toHaveAttribute('aria-pressed', 'false')
  }
  const card = page.getByRole('region', { name: `All time · since ${first}` })
  await expect(card).toBeVisible()
  await expect(page.getByText(`€70 today · −€30 since ${first}`, { exact: true })).toBeVisible()
  await expect(card.getByText('Start', { exact: true })).toBeVisible()
  await expect(card.getByText('End', { exact: true })).toBeVisible()
  await expect(card.getByText('Income', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: `${current - 1} · full year` })).toHaveCount(0)
})

test("one account picked counts its transfers in the card's year", async ({ page, core, ledger }) => {
  await seedHistory(page, core, ledger)
  // A second account, so one picked is a selection rather than every account
  await core.post(`/workspaces/${ledger.workspace.id}/accounts`, { name: 'Savings', currency: 'EUR' })

  await page.goto(summaryOf(ledger))
  await expect(page.getByRole('heading', { name: 'Balance by year' })).toBeVisible()
  const yearly = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      url.pathname.endsWith('/statistics/cashflow') &&
      url.searchParams.get('granularity') === 'YEAR' &&
      url.searchParams.get('includeTransfers') === 'true' &&
      url.searchParams.has('from')
    )
  })
  await pickAccounts(page, ['Wallet'])
  expect((await yearly).status()).toBe(200)
})
