import {
  expect,
  localDaysAgo,
  NEGATIVE,
  POSITIVE,
  test,
  type Account,
  type OperationItem,
} from './fixtures.ts'

// Entries dated after today: labelled, out of today's balance, and edited without losing their date (§4.5.1).
// Core must accept them (4.18a); the form offers no future day for a new one, so they are written through Core.

test('a planned operation is labelled, leaves the balance alone, and an edit keeps its date', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account } = ledger
  const comment = `planned ${Date.now()}`
  const occurredAt = await localDaysAgo(page, -3)
  await core.post(`/workspaces/${workspace.id}/operations`, {
    kind: 'EXPENSE',
    amount: 25,
    accountId: account.id,
    occurredAt,
    comment,
  })

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  const row = page.getByRole('button', { name: new RegExp(comment) })
  const day = page.locator('section', { has: row })
  await expect(day.getByRole('heading')).toContainText('Planned')
  const header = page.getByText(/^Balance /)
  await expect(header).toHaveText(POSITIVE('0.00'))

  await row.click()
  const dialog = page.getByRole('dialog')
  const date = dialog.locator('input[type="datetime-local"]')
  await expect(date).toHaveValue(occurredAt.slice(0, 16))
  await dialog.getByLabel('Amount').fill('40')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText('40.00')
  const feed = await core.get<{ items: OperationItem[] }>(`/workspaces/${workspace.id}/feed`)
  const kept = feed.items.find((item) => item.comment === comment)!.occurredAt
  expect([kept.slice(0, 16), kept.slice(-6)]).toEqual([occurredAt.slice(0, 16), occurredAt.slice(-6)])

  // Moved to the past it counts at once, under a day no longer planned
  await row.click()
  await date.fill((await localDaysAgo(page, 1)).slice(0, 16))
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(header).toHaveText(NEGATIVE('40.00'))
  await expect(day.getByRole('heading')).not.toContainText('Planned')
})

test('a planned transfer opens on its own date and an edit keeps it', async ({ page, core, ledger }) => {
  const { workspace, account } = ledger
  const savings = await core.post<Account>(`/workspaces/${workspace.id}/accounts`, {
    name: 'Savings',
    currency: 'EUR',
  })
  const comment = `planned ${Date.now()}`
  const occurredAt = await localDaysAgo(page, -3)
  await core.post(`/workspaces/${workspace.id}/transfers`, {
    source: { accountId: account.id, amount: 30 },
    target: { accountId: savings.id, amount: 30 },
    occurredAt,
    comment,
  })

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  const row = page.getByRole('button', { name: new RegExp(comment) })
  await expect(page.locator('section', { has: row }).getByRole('heading')).toContainText('Planned')

  await row.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('input[type="datetime-local"]')).toHaveValue(occurredAt.slice(0, 16))
  const sent = page.waitForRequest((request) => request.method() === 'PUT')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  expect((await sent).postDataJSON().occurredAt.slice(0, 16)).toBe(occurredAt.slice(0, 16))
})
