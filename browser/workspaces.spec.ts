import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Workspace } from './fixtures.ts'

const DUMP_S = fileURLToPath(new URL('../dumps/mok/S/S.mok', import.meta.url))

test('a workspace goes from new through archived to deleted, its first account closing import', async ({
  page,
  core,
}) => {
  const name = `Browser flow ${Date.now()}`
  await page.goto('/workspaces/new')
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  // Expense, Income and Accounts all skipped, so only the workspace is created and it stays NEW
  for (let step = 0; step < 3; step++) {
    await page.getByRole('button', { name: 'Skip' }).click()
  }
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/)
  const id = new URL(page.url()).pathname.split('/').pop()!

  try {
    const banner = page.getByText('Anything you add yourself closes import for good.')
    await expect(banner).toBeVisible()

    await page.goto(`/w/${id}/accounts`)
    await page.getByRole('button', { name: 'Add account' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Adding one closes import for this workspace for good.')).toBeVisible()
    await dialog.getByLabel('Name', { exact: true }).fill('Current')
    await dialog.getByLabel('Balance today (optional)').fill('100')
    await dialog.getByRole('button', { name: 'Add account' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('€100.00').first()).toBeVisible()
    await expect(banner).toBeHidden()

    await page.goto(`/w/${id}/import`)
    await expect(page.getByText('Import is closed')).toBeVisible()

    await page.goto(`/w/${id}/settings`)
    await page.getByRole('button', { name: 'Archive workspace' }).click()
    const archived = page.getByText('This workspace is archived.')
    await expect(archived).toBeVisible()
    await page.goto(`/w/${id}/operations`)
    await expect(archived).toBeVisible()
    const add = page.getByRole('button', { name: 'Add operation' })
    await expect(add).toHaveCount(0)

    await page.getByRole('button', { name: 'Unarchive' }).click()
    await expect(archived).toBeHidden()
    await expect(add).toBeVisible()

    const renamed = `${name} b`
    await page.goto(`/w/${id}/settings`)
    await page.getByLabel('Name', { exact: true }).fill(renamed)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()

    await page.getByRole('button', { name: 'Delete workspace…' }).click()
    const confirm = page.getByRole('dialog')
    const forever = confirm.getByRole('button', { name: 'Delete forever' })
    await expect(forever).toBeDisabled()
    await confirm.getByRole('textbox').fill(renamed)
    await forever.click()
    await expect(page).toHaveURL(/\/workspaces$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText(renamed)).toHaveCount(0)
  } finally {
    await core.deleteWorkspaceIfThere(id)
  }
})

test('a save over a workspace changed elsewhere is refused and offers a reload', async ({
  page,
  core,
  ledger,
}) => {
  const { id } = ledger.workspace
  await page.goto(`/w/${id}/settings`)
  const name = page.getByLabel('Name', { exact: true })
  await expect(name).toBeVisible()

  const current = await core.get<Workspace>(`/workspaces/${id}`)
  await core.put(`/workspaces/${id}`, {
    version: current.version,
    workspaceName: 'Renamed elsewhere',
    defaultCurrency: 'EUR',
  })

  await name.fill('Renamed here')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^This changed in another tab or device\./)).toBeVisible()

  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(name).toHaveValue('Renamed elsewhere')
})

test('an operation submitted after the workspace was archived elsewhere is refused, the form kept', async ({
  page,
  core,
  ledger,
}) => {
  const { workspace, account } = ledger
  await page.goto(`/w/${workspace.id}/accounts/${account.id}`)
  await page.getByRole('button', { name: 'Add operation' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('25')

  const current = await core.get<Workspace>(`/workspaces/${workspace.id}`)
  await core.post(`/workspaces/${workspace.id}/archive?version=${current.version}`, undefined)

  await dialog.getByRole('button', { name: 'Add expense' }).click()
  // In the web UI's words, not Core's, which name the workspace's id
  await expect(dialog).toContainText('This workspace cannot be changed now')
  await expect(dialog.getByLabel('Amount')).toHaveValue('25')
})

for (const gateway of [
  { by: 'the BFF', status: 504, body: 'Gateway Timeout' },
  { by: 'Cloudflare', status: 524, body: '<!DOCTYPE html><title>A timeout occurred</title>' },
]) {
  test(`an upload ${gateway.by} gave up on reads the workspace to say whether anything landed`, async ({
    page,
    core,
  }) => {
    const workspace = await core.post<Workspace>('/workspaces', {
      workspaceName: `Browser flow ${Date.now()}`,
      defaultCurrency: 'EUR',
    })
    try {
      // The importer is never reached, so the workspace stays NEW: what a timeout looks like when nothing landed
      await page.route(`**/api/v1/workspaces/${workspace.id}/import`, (route) =>
        route.fulfill({ status: gateway.status, contentType: 'text/html', body: gateway.body }),
      )
      await page.goto(`/w/${workspace.id}/import`)
      await page.locator('input[type="file"]').setInputFiles({
        name: 'dump.mok',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('not read'),
      })
      await page.getByRole('button', { name: 'Import', exact: true }).click()

      await expect(page.getByText('The import did not finish, so nothing was kept.')).toBeVisible()
      await page.getByRole('button', { name: 'Choose another file' }).click()
      await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
    } finally {
      await core.deleteWorkspaceIfThere(workspace.id)
    }
  })
}

test("an import that finished behind Cloudflare's timeout is read as landed", async ({ page, core }) => {
  const workspace = await core.post<Workspace>('/workspaces', {
    workspaceName: `Browser flow ${Date.now()}`,
    defaultCurrency: 'EUR',
  })
  try {
    await page.route(`**/api/v1/workspaces/${workspace.id}/import`, async (route) => {
      const imported = await page.request.post(`/api/v1/workspaces/${workspace.id}/import`, {
        multipart: {
          file: { name: 'S.mok', mimeType: 'application/octet-stream', buffer: readFileSync(DUMP_S) },
          // The dump read in the browser's zone, as the web UI sends it
          timeZone: await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
        },
        headers: { Origin: new URL(page.url()).origin },
        timeout: 120_000,
      })
      expect(imported.status()).toBe(200)
      await route.fulfill({ status: 524, contentType: 'text/html', body: '<!DOCTYPE html>' })
    })
    await page.goto(`/w/${workspace.id}/import`)
    await page.locator('input[type="file"]').setInputFiles(DUMP_S)
    await page.getByRole('button', { name: 'Import', exact: true }).click()

    await expect(
      page.getByText('The import finished after the connection gave up, so its summary was lost'),
    ).toBeVisible({ timeout: 30_000 })
  } finally {
    await core.deleteWorkspaceIfThere(workspace.id)
  }
})

test('a file the importer refuses says why in a card, the workspace still empty', async ({ page, core }) => {
  const workspace = await core.post<Workspace>('/workspaces', {
    workspaceName: `Browser flow ${Date.now()}`,
    defaultCurrency: 'EUR',
  })
  try {
    await page.goto(`/w/${workspace.id}/import`)
    // Through the real importer: no SQLite header, so it refuses the file before Core sees anything
    await page.locator('input[type="file"]').setInputFiles({
      name: 'dump.mok',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('This is not a SQLite file.'),
    })
    await page.getByRole('button', { name: 'Import', exact: true }).click()

    const card = page.getByRole('alert').filter({ hasText: 'Nothing was imported' })
    await expect(card).toContainText('The uploaded file is not a .mok dump')
    await expect(card).toContainText('is still empty')
    const current = await core.get<Workspace>(`/workspaces/${workspace.id}`)
    expect(current.status).toBe('NEW')
  } finally {
    await core.deleteWorkspaceIfThere(workspace.id)
  }
})

test('a workspace that does not exist shows not found', async ({ page }) => {
  await page.goto('/w/00000000-0000-7000-8000-000000000000')
  await expect(page.getByText('Page not found')).toBeVisible()
})
