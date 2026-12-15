import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 1600, height: 1000}})

async function setupParagraph(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const paragraph = doc.schemas.createSnapshot('paragraph', ['测试浮动文本工具栏颜色与背景图形高亮'])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
    await doc.navigateToBlock(paragraph.id)
    doc.crud.undoManager.clearHistory()
    return paragraph.id as string
  })
}

test('浮动文本工具栏设置颜色与背景图形后立即高亮，撤销与重选后保持同步', async ({page}) => {
  const id = await setupParagraph(page)

  await page.evaluate(blockId => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.root.hostElement.focus({preventScroll: true})
    doc.getBlockById(blockId).setInlineRange(0, 6)
  }, id)

  const toolbar = page.locator('.float-text-toolbar')
  await expect(toolbar).toBeVisible()

  const colorBtn = toolbar.locator('bc-float-toolbar-item').filter({has: page.locator('.bc_bianji')})
  await colorBtn.hover()

  const picker = page.locator('bc-color-picker')
  await expect(picker).toBeVisible()

  const fontItems = picker.locator('.bc-color-group').nth(0).locator('.bc-color-group-list__item')
  const bgItems = picker.locator('.bc-color-group').nth(1).locator('.bc-color-group-list__item')
  const bgGraphItems = picker.locator('.bg-graph-item')

  // 未设置时：默认字体色、透明背景色、无背景图形均应高亮。
  await expect(fontItems.nth(0)).toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(0)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(0)).toHaveClass(/\bactive\b/)

  // 设置字体颜色（红色 #E03E3E）。
  await fontItems.nth(9).click()
  await expect(fontItems.nth(9)).toHaveClass(/\bactive\b/)
  await expect(fontItems.nth(0)).not.toHaveClass(/\bactive\b/)
  await expect(fontItems.nth(9)).toHaveCSS('outline-width', '2px')
  await expect(fontItems.nth(9)).toHaveCSS('outline-color', 'rgb(72, 87, 226)')
  await expect(colorBtn).toHaveCSS('color', 'rgb(224, 62, 62)')

  // 设置背景颜色（黄色 #FBF3DB）。
  await bgItems.nth(4).click()
  await expect(bgItems.nth(4)).toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(0)).not.toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(4)).toHaveCSS('outline-width', '2px')
  await expect(colorBtn).toHaveCSS('background-color', 'rgb(251, 243, 219)')

  // 设置背景图形（圆角 r1），保持鼠标悬停在点击项上验证 active 边框不被 hover 覆盖。
  await bgGraphItems.nth(1).click()
  await expect(bgGraphItems.nth(1)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(0)).not.toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(1)).toHaveCSS('border-top-width', '2px')
  await expect(bgGraphItems.nth(1)).toHaveCSS('border-top-color', 'rgb(72, 87, 226)')

  // 切换背景图形为右边框 rb。
  await bgGraphItems.nth(2).click()
  await expect(bgGraphItems.nth(2)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(1)).not.toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(2)).toHaveCSS('border-top-color', 'rgb(72, 87, 226)')

  // 清除背景色和背景图形。
  await bgItems.nth(0).click()
  await expect(bgItems.nth(0)).toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(4)).not.toHaveClass(/\bactive\b/)

  await bgGraphItems.nth(0).click()
  await expect(bgGraphItems.nth(0)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(2)).not.toHaveClass(/\bactive\b/)

  // 再次设置为红色字 + 浅红底 + r1，然后取消选区再重选，确认高亮持久准确。
  await bgItems.nth(9).click()
  await bgGraphItems.nth(1).click()
  await expect(bgItems.nth(9)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(1)).toHaveClass(/\bactive\b/)

  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.blur()
  })
  await expect(toolbar).toHaveCount(0)

  await page.evaluate(blockId => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.root.hostElement.focus({preventScroll: true})
    doc.getBlockById(blockId).setInlineRange(0, 6)
  }, id)
  await expect(toolbar).toBeVisible()
  await colorBtn.hover()
  await expect(picker).toBeVisible()
  await expect(fontItems.nth(9)).toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(9)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(1)).toHaveClass(/\bactive\b/)

  // 撤销上一步背景图形设置后，打开中的浮层同步切回无背景图形高亮。
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.crud.undoManager.undo()
  })
  await expect(bgGraphItems.nth(0)).toHaveClass(/\bactive\b/)
  await expect(bgGraphItems.nth(1)).not.toHaveClass(/\bactive\b/)
})

test('代码块浮动颜色工具栏设置颜色后立即高亮', async ({page}) => {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)

  const codeId = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const code = doc.schemas.createSnapshot('code', ['const colorHighlight = true;'])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [code])
    await doc.navigateToBlock(code.id)
    return code.id as string
  })

  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.root.hostElement.focus({preventScroll: true})
    doc.getBlockById(id).setInlineRange(0, 5)
    const plugin = doc.config.plugins.find((p: any) => p.name === 'text-marker-toolbar')
    plugin?.openToolbar()
  }, codeId)

  const markerToolbar = page.locator('.text-marker-toolbar')
  await expect(markerToolbar).toBeVisible()
  const colorBtn = markerToolbar.locator('bc-float-toolbar-item').filter({has: page.locator('.bc_bianji')})
  await colorBtn.hover()

  const picker = page.locator('bc-color-picker')
  await expect(picker).toBeVisible()

  const fontItems = picker.locator('.bc-color-group').nth(0).locator('.bc-color-group-list__item')
  const bgItems = picker.locator('.bc-color-group').nth(1).locator('.bc-color-group-list__item')

  await fontItems.nth(6).click()
  await expect(fontItems.nth(6)).toHaveClass(/\bactive\b/)
  await expect(colorBtn).toHaveCSS('color', 'rgb(11, 110, 153)')

  await bgItems.nth(5).click()
  await expect(bgItems.nth(5)).toHaveClass(/\bactive\b/)
  await expect(colorBtn).toHaveCSS('background-color', 'rgb(221, 237, 234)')

  // 重选代码块已设色片段后，再次打开色盘应保持对应颜色高亮。
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.blur()
  })
  await expect(markerToolbar).toHaveCount(0)

  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.root.hostElement.focus({preventScroll: true})
    doc.getBlockById(id).setInlineRange(0, 5)
    const plugin = doc.config.plugins.find((p: any) => p.name === 'text-marker-toolbar')
    plugin?.openToolbar()
  }, codeId)
  await expect(markerToolbar).toBeVisible()
  await colorBtn.hover()
  await expect(picker).toBeVisible()
  await expect(fontItems.nth(6)).toHaveClass(/\bactive\b/)
  await expect(bgItems.nth(5)).toHaveClass(/\bactive\b/)
})
