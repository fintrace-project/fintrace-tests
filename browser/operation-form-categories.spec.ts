import type { Page } from '@playwright/test'
import { expect, test, type Category, type Core, type OperationItem, type Workspace } from './fixtures.ts'

const tabBar = (page: Page) => page.locator('nav[aria-label="Workspace sections"]').filter({ visible: true })

async function openForm(page: Page, workspace: Workspace) {
  await page.goto(`/w/${workspace.id}`)
  await tabBar(page).getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Amount')).toBeVisible()
  return dialog
}

async function categoryNamed(core: Core, workspace: Workspace, name: string): Promise<Category> {
  const categories = await core.get<{ items: Category[] }>(`/workspaces/${workspace.id}/categories`)
  return categories.items.find((category) => category.name === name)!
}

async function operations(core: Core, workspace: Workspace): Promise<OperationItem[]> {
  const feed = await core.get<{ items: OperationItem[] }>(`/workspaces/${workspace.id}/feed`)
  return feed.items.filter((item) => item.type === 'OPERATION')
}

test('a category added from the form with an icon is picked, and saved with the operation', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace } = ledger
  const dialog = await openForm(page, workspace)
  // Typed first, so a category form submitting the operation's too would save it here
  await dialog.getByLabel('Amount').fill('7')

  await dialog.getByRole('button', { name: 'New category' }).click()
  const create = page.getByRole('dialog', { name: 'New category' })
  await create.getByLabel('Name').fill('Pets')
  await create.getByRole('button', { name: 'Choose an icon' }).click()
  // The picker takes the dialog's place, titled by the typed name
  const picker = page.getByRole('dialog', { name: 'Pets' })
  await picker.getByLabel('Search icons').fill('pets')
  await picker.getByRole('button', { name: 'Pets', exact: true }).click()
  await picker.getByRole('button', { name: 'Save' }).click()
  await create.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(create).toBeHidden()

  await expect(dialog.getByRole('button', { name: 'Pets', pressed: true })).toBeVisible()
  expect(await operations(core, workspace)).toHaveLength(0)

  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()
  const pets = await categoryNamed(core, workspace, 'Pets')
  expect(pets.parentId).toBe(ledger.expenseRoot.id)
  expect(pets.icon).toBe('icon.family.pets')
  expect((await operations(core, workspace)).map((item) => item.categoryId)).toEqual([pets.id])
})

test('a subcategory added under a group of children is picked, and saved with the operation', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, expenseRoot } = ledger
  const food = await core.post<Category>(`/workspaces/${workspace.id}/categories`, {
    name: 'Food',
    parentId: expenseRoot.id,
  })
  await core.post(`/workspaces/${workspace.id}/categories`, { name: 'Cafes', parentId: food.id })

  const dialog = await openForm(page, workspace)
  await dialog.getByLabel('Amount').fill('4')
  await dialog.getByRole('button', { name: 'Food' }).click()
  await dialog.getByRole('button', { name: 'New subcategory' }).click()
  const create = page.getByRole('dialog', { name: 'New subcategory in Food' })
  await create.getByLabel('Name').fill('Bakery')
  await create.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(create).toBeHidden()

  await expect(dialog.getByRole('button', { name: 'Bakery', pressed: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Add expense' }).click()
  await expect(dialog).toBeHidden()
  const bakery = await categoryNamed(core, workspace, 'Bakery')
  expect(bakery.parentId).toBe(food.id)
  expect((await operations(core, workspace)).map((item) => item.categoryId)).toEqual([bakery.id])
})

test("the form's Manage categories closes it and goes to the Categories page", async ({ page, ledger }) => {
  const { workspace } = ledger
  const dialog = await openForm(page, workspace)
  await dialog.getByRole('link', { name: 'Manage categories' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/w/${workspace.id}/categories$`))
})
