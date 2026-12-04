import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const ids = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const bookmark = doc.schemas.createSnapshot('bookmark', ['https://example.com/bookmark-test'])
    bookmark.props.title = '网页卡片交互测试'
    bookmark.props.description = '停留显示工具栏，正文选区不变'
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{insert: '正文选区保持'}]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph, bookmark])
    doc.crud.undoManager.clearHistory()
    return {bookmark: bookmark.id, paragraph: paragraph.id}
  })
  await expect(page.locator(`[data-block-id="${ids.bookmark}"] .bookmark-description`)).toBeVisible()
  return ids
}
const toolbar = '.iframe-toolbar'
async function select(page: Page, id: string) {
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.selectBlock(id)
  }, id)
}
async function selectedId(page: Page) {
  return page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.selection.value?.firstBlock.id)
}

test('五档 hover 不弹工具栏，仅混排及以上选中显示', async ({page}) => {
  const ids = await setup(page)
  const card = page.locator(`[data-block-id="${ids.bookmark}"]`)
  for (const [name, pinned] of [
    ['专注内容', false], ['轻量编辑', false], ['图文混排', true], ['布局调整', true], ['精细设计', true],
  ] as const) {
    await page.getByTestId('editing-experience').getByRole('button', {name, exact: true}).click()
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.getBlockById(id).setInlineRange(0, 2)
    }, ids.paragraph)
    await card.locator('.bookmark-description').hover()
    await page.waitForTimeout(300)
    await expect(page.locator(toolbar)).toHaveCount(0)
    expect(await selectedId(page)).toBe(ids.paragraph)
    await select(page, ids.bookmark)
    if (pinned) await expect(page.locator(toolbar)).toBeVisible()
    else {
      await page.waitForTimeout(300)
      await expect(page.locator(toolbar)).toHaveCount(0)
    }
    await expect(page.locator('bc-fixed-toolbar')).toBeVisible()
  }
})

test('混排选中后子菜单可操作，转换与撤销保留内容', async ({page}) => {
  const ids = await setup(page)
  await page.getByTestId('editing-experience').getByRole('button', {name: '图文混排', exact: true}).click()
  await page.locator(`[data-block-id="${ids.bookmark}"] .bookmark-description`).click()
  const trigger = page.locator(toolbar).getByText('卡片视图', {exact: true})
  await trigger.hover()
  const menu = page.locator('bc-float-toolbar[direction="column"]')
  await menu.getByText('链接视图', {exact: true}).hover()
  await page.waitForTimeout(350)
  await expect(page.locator(toolbar)).toBeVisible()
  await menu.getByText('链接视图', {exact: true}).click()
  await expect(page.locator(`[data-block-id="${ids.bookmark}"]`)).toHaveCount(0)
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.crud.undoManager.undo())
  await expect(page.locator(`[data-block-id="${ids.bookmark}"] .bookmark-title`)).toContainText('网页卡片交互测试')
})

test('关闭配置与只读收起工具栏，卡片链接仍可访问', async ({page, context}) => {
  const ids = await setup(page)
  const card = page.locator(`[data-block-id="${ids.bookmark}"]`)
  await select(page, ids.bookmark)
  await expect(page.locator(toolbar)).toBeVisible()
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.configure({experience: 'mixed', overrides: {plugins: {bookmarkToolbar: {enabled: false}}}})
  })
  await expect(page.locator(toolbar)).toHaveCount(0)
  await card.hover()
  await page.waitForTimeout(300)
  await expect(page.locator(toolbar)).toHaveCount(0)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {bookmarkToolbar: {enabled: true}}})
    doc.toggleReadonly(true)
  })
  await select(page, ids.bookmark)
  await card.hover()
  await page.waitForTimeout(300)
  await expect(page.locator(toolbar)).toHaveCount(0)
  await context.route('https://example.com/bookmark-test', route => route.fulfill({body: 'bookmark target'}))
  const popupPromise = page.waitForEvent('popup')
  await card.locator('a.bookmark-link').click()
  const popup = await popupPromise
  await popup.waitForLoadState()
  expect(popup.url()).toBe('https://example.com/bookmark-test')
  await popup.close()
})
