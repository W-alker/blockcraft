import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname) ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const id = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const snapshot = doc.schemas.createSnapshot('table', [3, 3, [
      ['Alpha Beta Gamma', '第二格', '第三格'], ['Delta Epsilon Zeta', '第五格', '第六格'], ['Eta Theta Iota', '第八格', '第九格'],
    ]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
    doc.interaction.set('mixed')
    await doc.navigateToBlock(snapshot.id)
    const table = doc.getBlockById(snapshot.id)
    const first = doc.model.getChildrenIds(table.getCellByCoordinate(0, 0).id)[0]
    const second = doc.model.getChildrenIds(table.getCellByCoordinate(1, 0).id)[0]
    doc.crud.undoManager.clearHistory()
    ;(window as any).__tableExclusion = {doc, table, first, second}
    return snapshot.id as string
  })
  return page.locator(`[data-block-id="${id}"]`)
}

const structure = (page: Page) => page.locator('.cdk-overlay-pane table-structure-toolbar')
const textToolbar = (page: Page) => page.locator('.cdk-overlay-pane .float-text-toolbar')
async function textRange(page: Page, second = false) {
  await page.evaluate(second => {
    const state = (window as any).__tableExclusion
    state.doc.root.hostElement.focus()
    state.doc.getBlockById(second ? state.second : state.first).setInlineRange(0, 5)
  }, second)
}

for (const kind of ['cells', 'row', 'col'] as const) {
  test(`${kind}: text formatting and table structure tools switch exclusively without changing targets`, async ({page}) => {
    const table = await setup(page)
    await table.locator('.paragraph-block').first().click()
    await expect(structure(page)).toBeVisible()
    await textRange(page)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    await page.evaluate(kind => {
      const {doc, table} = (window as any).__tableExclusion
      if (kind === 'row') table.onRowBarSelected([0, 0])
      else if (kind === 'col') table.onColBarSelected([0, 0])
      else doc.selection.setTableCellSelection(table, table.getCellByCoordinate(0, 0), table.getCellByCoordinate(1, 1))
    }, kind)
    await expect(textToolbar(page)).toHaveCount(0)
    await expect(structure(page)).toBeVisible()
    await textRange(page)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    await textRange(page, true)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    expect(await page.evaluate(() => {
      const {doc, second} = (window as any).__tableExclusion
      const s = doc.selection.value
      return {block: s.start.blockId === second, start: s.start.offset, end: s.end.offset}
    })).toEqual({block: true, start: 0, end: 5})
  })
}

test('native word selection hides the structure menu; returning to a caret restores it', async ({page}) => {
  const table = await setup(page)
  const paragraph = table.locator('.paragraph-block').first()
  await paragraph.dblclick({position: {x: 22, y: 12}})
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.doc.selection.value?.collapsed)).toBe(false)
  await expect(structure(page)).toHaveCount(0)
  await expect(textToolbar(page)).toBeVisible()
  await paragraph.click({position: {x: 22, y: 12}})
  await expect(textToolbar(page)).toHaveCount(0)
  await expect(structure(page)).toBeVisible()
})

test('range formatting stays undoable and a pending text toolbar cannot reappear over row tools', async ({page}) => {
  const table = await setup(page)
  await table.locator('.paragraph-block').first().click()
  await textRange(page)
  await expect(textToolbar(page)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+b')
  expect(await page.evaluate(() => {
    const {doc, first} = (window as any).__tableExclusion
    return doc.model.getTextDeltas(first).some((d: any) => d.attributes?.['a:bold'])
  })).toBe(true)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await page.evaluate(() => {
    const {doc, first} = (window as any).__tableExclusion
    return doc.model.getTextDeltas(first).some((d: any) => d.attributes?.['a:bold'])
  })).toBe(false)
  await textRange(page)
  await page.evaluate(() => {
    const {table} = (window as any).__tableExclusion
    table.onRowBarSelected([0, 0])
  })
  await expect(structure(page)).toBeVisible()
  await expect(textToolbar(page)).toHaveCount(0)
  // Past the configured debounce: stale text opens must not overlap the row menu.
  await page.waitForTimeout(450)
  await expect(textToolbar(page)).toHaveCount(0)
  await structure(page).locator('button').filter({has: page.locator('i.bc_xiajiantou-jia')}).click()
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.table.rowLength)).toBe(4)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.table.rowLength)).toBe(3)
})
