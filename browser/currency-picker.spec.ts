import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

// Playwright opens no soft keyboard: a short viewport stands in for the room one leaves
const KEYBOARD_UP = { width: 412, height: 420 }

async function expectInViewport(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  const viewport = page.viewportSize()!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)
}

test("the currency picker's search is in view and waits for a tap; a search narrows the list to a pick", async ({
  page,
  ledger,
}) => {
  await page.goto(`/w/${ledger.workspace.id}/accounts`)
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Currency').click()

  const search = page.getByRole('combobox', { name: 'Search currencies' })
  await expectInViewport(page, search)
  // A touch screen: the keyboard opens when the search is tapped, not with the picker
  await expect(search).not.toBeFocused()

  await search.fill('yen')
  const options = page.getByRole('listbox', { name: 'Currencies' }).getByRole('option')
  await expect(options.filter({ hasText: 'JPY' })).toHaveCount(1)
  await expect(options.filter({ hasText: 'EUR' })).toHaveCount(0)
  await options.filter({ hasText: 'JPY' }).click()
  await expect(page.getByLabel('Currency')).toContainText('JPY')
})

test('with the keyboard up the currency picker shrinks to the room left, its search in view', async ({
  page,
  ledger,
}) => {
  await page.setViewportSize(KEYBOARD_UP)
  await page.goto(`/w/${ledger.workspace.id}/accounts`)
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Currency').click()

  const list = page.getByRole('listbox', { name: 'Currencies' })
  await expect(list).toBeVisible()
  await expectInViewport(page, page.getByRole('combobox', { name: 'Search currencies' }))
  await expectInViewport(page, page.locator('[data-slot="popover-content"]'))
})

test("with the keyboard up the feed's categories picker keeps its search and Apply in view", async ({
  page,
  ledger,
}) => {
  await page.setViewportSize(KEYBOARD_UP)
  await page.goto(`/w/${ledger.workspace.id}/operations`)
  await page.getByRole('button', { name: 'Categories', exact: true }).click()

  const popover = page.getByRole('dialog')
  const search = popover.getByRole('searchbox', { name: 'Search categories' })
  await expectInViewport(page, search)
  await expect(search).not.toBeFocused()
  await expectInViewport(page, popover.getByRole('button', { name: 'Apply' }))
  await expectInViewport(page, popover)
})
