import { expect, test, type OperationItem } from './fixtures.ts'

// A summer-time zone with the clock in winter, so today's offset and the typed date's differ (§6.5)
test.use({ timezoneId: 'America/New_York' })

test('an operation dated in July, entered in December, keeps the summer offset and its own day', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account } = ledger
  // Date.now only, timers still run: December, when New York is at -05:00
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00'))
  const comment = `zones ${Date.now()}`

  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('25')
  await dialog.locator('input[type="datetime-local"]').fill('2026-07-15T23:30')
  await dialog.getByLabel('Comment (optional)').fill(comment)
  const sent = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && request.url().endsWith(`/workspaces/${workspace.id}/operations`),
  )
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()

  expect((await sent).postDataJSON().occurredAt).toBe('2026-07-15T23:30:00-04:00')
  const feed = await core.get<{ items: OperationItem[] }>(`/workspaces/${workspace.id}/feed`)
  const written = feed.items.find((item) => item.comment === comment)!.occurredAt
  expect([written.slice(0, 16), written.slice(-6)]).toEqual(['2026-07-15T23:30', '-04:00'])

  // Under 15 July, and the form opens on 23:30 as typed, not on the browser's December offset
  const row = page.getByRole('button', { name: new RegExp(comment) })
  await expect(page.locator('section', { has: row }).getByRole('heading')).toHaveText(/15 July 2026/)
  await row.click()
  await expect(dialog.locator('input[type="datetime-local"]')).toHaveValue('2026-07-15T23:30')
})
