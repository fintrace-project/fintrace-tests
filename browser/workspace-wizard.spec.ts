import {
  expect,
  longPress,
  test,
  type Account,
  type Category,
  type Core,
  type Workspace,
} from './fixtures.ts'
import type { Locator, Page } from '@playwright/test'

// A new workspace's Start empty path (4.33b): the default tree adjusted on the Categories page's tiles, the
// first accounts drafted, nothing sent until Create

type Named = Workspace & { name: string }
type Iconed = Category & { kind: string }

// Anchored, so "Actions for Food" is not the tile; a parent's badge is read before its name
const tile = (within: Locator, name: string) =>
  within.getByRole('button', { name: new RegExp(`^(\\d+ subcategor\\w+ )?${name}$`) })

async function chooseFromMenu(page: Page, target: Locator, item: string) {
  await longPress(page, target)
  await page.getByRole('menuitem', { name: item }).click()
}

async function startEmpty(page: Page, name: string) {
  await page.goto('/workspaces/new')
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
}

async function draftAccount(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toBeHidden()
}

// A workspace made through the UI may exist before its page does, as when a send fails halfway
async function deleteWorkspaceNamed(core: Core, name: string) {
  const { items } = await core.get<{ items: Named[] }>('/workspaces')
  for (const workspace of items.filter((each) => each.name === name)) {
    await core.deleteWorkspaceIfThere(workspace.id)
  }
}

const idFromUrl = (page: Page) => new URL(page.url()).pathname.split('/').pop()!

const categoriesOf = async (core: Core, id: string) =>
  (await core.get<{ items: Iconed[] }>(`/workspaces/${id}/categories`)).items

test('Start empty sends an adjusted tree and the seeded accounts as edited, and activates the workspace', async ({
  page,
  core,
}) => {
  const name = `Browser flow ${Date.now()}`
  try {
    await startEmpty(page, name)
    const expense = page.getByRole('region', { name: 'Expense' })
    const dialog = page.getByRole('dialog')

    await tile(expense, 'Food').click()
    await chooseFromMenu(page, tile(expense, 'Cafes'), 'Edit')
    await dialog.getByLabel('Name').fill('Coffee')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()

    await tile(expense, 'Transport').click()
    await chooseFromMenu(page, tile(expense, 'Taxi'), 'Remove')
    await expect(tile(expense, 'Taxi')).toHaveCount(0)

    await tile(expense, 'Home').click()
    await expense.getByRole('button', { name: 'New subcategory' }).click()
    await dialog.getByLabel('Name').fill('Garden')
    await dialog.getByRole('button', { name: 'Choose an icon' }).click()
    await dialog.getByLabel('Search icons').fill('garden')
    await dialog.getByRole('button', { name: 'Garden', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(dialog).toBeHidden()

    // A sibling's name is refused, case and spaces aside, and the dialog stays open
    await expense.getByRole('button', { name: 'New subcategory' }).click()
    await dialog.getByLabel('Name').fill(' garden ')
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(dialog.getByText('A category here already has this name')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(tile(expense, 'Garden')).toHaveCount(1)

    // Two levels only: opened, a subcategory adds no group of its own, so Home's is the one add tile
    await tile(expense, 'Garden').click()
    await expect(tile(expense, 'Garden')).toHaveAttribute('aria-pressed', 'true')
    await expect(expense.getByRole('button', { name: 'New subcategory' })).toHaveCount(1)

    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('region', { name: 'Income' })).toBeVisible()
    await page.getByRole('button', { name: 'Next' }).click()

    // Seeded at a recorded zero: Current edited into Card, Savings removed, Cash kept, a Loan added with no balance
    await page.getByRole('button', { name: 'Edit Current' }).click()
    await dialog.getByLabel('Name', { exact: true }).fill('Card')
    await dialog.getByLabel('Balance today (optional)').fill('100')
    await dialog.getByRole('button', { name: 'Choose an icon' }).click()
    await dialog.getByLabel('Search icons').fill('wallet')
    await dialog.getByRole('button', { name: 'Wallet', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    // Back on the form, what was typed kept through the picker
    await expect(dialog.getByLabel('Balance today (optional)')).toHaveValue('100')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await page.getByRole('button', { name: 'Remove Savings' }).click()
    await draftAccount(page, 'Loan')
    await page.getByRole('button', { name: 'Create workspace' }).click()
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/)
    const id = idFromUrl(page)

    const categories = await categoriesOf(core, id)
    const named = (each: string) => categories.find((category) => category.name === each)
    expect(named('Coffee')?.parentId).toBe(named('Food')?.id)
    expect(named('Garden')?.parentId).toBe(named('Home')?.id)
    expect(named('Cafes')).toBeUndefined()
    expect(named('Taxi')).toBeUndefined()
    expect(named('Groceries')?.icon).toBe('icon.food.groceries')
    expect(named('Garden')?.icon).toBe('icon.home.garden')

    const accounts = (await core.get<{ items: Account[] }>(`/workspaces/${id}/accounts`)).items
    expect(accounts.map((account) => account.name).sort()).toEqual(['Card', 'Cash', 'Loan'])
    const account = (each: string) => accounts.find((one) => one.name === each)!
    expect(account('Card').icon).toBe('icon.finance.wallet')
    expect(account('Cash').icon).toBe('icon.finance.cash')
    expect(account('Loan').icon ?? null).toBeNull()
    const anchorsOf = async (each: string) =>
      (
        await core.get<{ items: { value: number }[] }>(
          `/workspaces/${id}/accounts/${account(each).id}/balance-anchors`,
        )
      ).items.map((anchor) => Number(anchor.value))
    expect(await anchorsOf('Card')).toEqual([100])
    expect(await anchorsOf('Cash')).toEqual([0])
    expect(await anchorsOf('Loan')).toEqual([])
    expect((await core.get<Workspace>(`/workspaces/${id}`)).status).toBe('ACTIVE')
  } finally {
    await deleteWorkspaceNamed(core, name)
  }
})

test('skipping Income sends only the expense tree', async ({ page, core }) => {
  const name = `Browser flow ${Date.now()}`
  try {
    await startEmpty(page, name)
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByRole('button', { name: 'Create workspace' }).click()
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/)

    const categories = await categoriesOf(core, idFromUrl(page))
    // The income branch holds only what Core seeds: its root and Others
    const income = categories.filter((category) => category.kind === 'INCOME')
    expect(income.every((category) => category.systemCode)).toBe(true)
    expect(income).toHaveLength(2)
    expect(categories.some((category) => category.name === 'Groceries')).toBe(true)
  } finally {
    await deleteWorkspaceNamed(core, name)
  }
})

test('skipping all three steps creates only the workspace, still open to import', async ({ page, core }) => {
  const name = `Browser flow ${Date.now()}`
  try {
    await startEmpty(page, name)
    for (let step = 0; step < 3; step++) {
      await page.getByRole('button', { name: 'Skip' }).click()
    }
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/)

    expect((await core.get<Workspace>(`/workspaces/${idFromUrl(page)}`)).status).toBe('NEW')
    await expect(page.getByText('Anything you add yourself closes import for good.')).toBeVisible()
  } finally {
    await deleteWorkspaceNamed(core, name)
  }
})

test('Import history creates the workspace on Import, and a retry after a refused file creates no second', async ({
  page,
  core,
}) => {
  const name = `Browser flow ${Date.now()}`
  const named = async () =>
    (await core.get<{ items: Named[] }>('/workspaces')).items.filter((each) => each.name === name)
  // Through the real importer: no SQLite header, so it refuses the file before Core sees anything
  const notADump = {
    name: 'dump.mok',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('This is not a SQLite file.'),
  }
  const nameField = page.getByLabel('Name', { exact: true })
  try {
    await page.goto('/workspaces/new')
    // Core refuses a name holding a slash, so the first Import's create is refused
    await nameField.fill(`${name}/`)
    await page.getByText('Import history', { exact: true }).click()
    await expect(page.getByText('1 of 2')).toBeVisible()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText('2 of 2')).toBeVisible()
    await page.locator('input[type="file"]').setInputFiles(notADump)
    await page.getByRole('button', { name: 'Import', exact: true }).click()

    // Back on step 1 with the refusal, the file still chosen for step 2
    await expect(page.getByText('1 of 2')).toBeVisible()
    await expect(page.locator('#new-workspace-name-error')).toBeVisible()
    await nameField.fill(name)
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByText('dump.mok')).toBeVisible()
    // Nothing is created before a file goes out, nor by a refused create
    expect(await named()).toHaveLength(0)

    await page.getByRole('button', { name: 'Import', exact: true }).click()
    const card = page.getByRole('alert').filter({ hasText: 'Nothing was imported' })
    await expect(card).toContainText('The uploaded file is not a .mok dump')
    await expect(page).toHaveURL(/\/workspaces\/new$/)
    const [workspace] = await named()
    expect(workspace?.status).toBe('NEW')
    // The workspace exists now, so step 1 is out of reach
    await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0)

    // Counted only once the retry's upload has answered: the first card is still on screen until then
    await page.locator('input[type="file"]').setInputFiles(notADump)
    const retried = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/workspaces/${workspace!.id}/import`) &&
        response.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await retried
    await expect(card).toBeVisible()
    expect((await named()).map((each) => each.id)).toEqual([workspace!.id])

    await page.getByRole('button', { name: 'Open workspace' }).click()
    await expect(page).toHaveURL(new RegExp(`/w/${workspace!.id}$`))
  } finally {
    await deleteWorkspaceNamed(core, name)
  }
})

test('a failed category is listed, and a retry creates the rest', async ({ page, core }) => {
  const name = `Browser flow ${Date.now()}`
  try {
    // Core refuses Fuel once; every other request goes through
    let refused = false
    await page.route('**/api/v1/workspaces/*/categories', async (route) => {
      const request = route.request()
      if (!refused && request.method() === 'POST' && request.postDataJSON()?.name === 'Fuel') {
        refused = true
        await route.fulfill({ status: 500, contentType: 'text/plain', body: 'Internal Server Error' })
      } else {
        await route.continue()
      }
    })

    await startEmpty(page, name)
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Create workspace' }).click()

    const failed = page
      .getByRole('alert')
      .filter({ hasText: 'The workspace was created, but not everything in it' })
    await expect(failed).toContainText('Not created: Fuel, Current, Savings, Cash')
    await expect(page).toHaveURL(/\/workspaces\/new$/)

    await page.unroute('**/api/v1/workspaces/*/categories')
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/)

    const categories = await categoriesOf(core, idFromUrl(page))
    const named = (each: string) => categories.filter((category) => category.name === each)
    expect(named('Fuel')).toHaveLength(1)
    expect(named('Fuel')[0]?.parentId).toBe(named('Transport')[0]?.id)
    // Sent once each: the retry sent only what the first attempt had not
    expect(named('Groceries')).toHaveLength(1)
    const accounts = await core.get<{ items: Account[] }>(`/workspaces/${idFromUrl(page)}/accounts`)
    expect(accounts.items.map((account) => account.name).sort()).toEqual(['Cash', 'Current', 'Savings'])
  } finally {
    await deleteWorkspaceNamed(core, name)
  }
})
