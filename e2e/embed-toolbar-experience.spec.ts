import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route(/https:\/\/(?:example\.com|www\.figma\.com|embed\.figma\.com|juejin\.cn)\//,
    route => route.fulfill({contentType: 'text/html', body: '<button onclick="this.textContent=\'clicked\'">frame action</button>'}))
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const ids = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const columns = doc.schemas.createSnapshot('columns', [3])
    const sources = [
      ['embed', 'https://example.com/report.html'],
      ['figma-embed', 'https://www.figma.com/design/abcdefghijklmnopqrstuvwx/Test'],
      ['juejin-embed', 'https://juejin.cn/post/7312345678901234567'],
    ]
    const frames = sources.map(([flavour, url]) => doc.schemas.createSnapshot(flavour, [url]))
    columns.children.forEach((column: any, i: number) => { column.children = [frames[i]] })
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{insert: '普通正文'}]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph, columns])
    doc.crud.undoManager.clearHistory()
    return {frames: frames.map((frame: any) => frame.id), paragraph: paragraph.id}
  })
  await expect(page.locator(`[data-block-id="${ids.frames[0]}"] embed-frame-card`)).toBeVisible()
  return ids
}
async function resetSelection(page: Page, id: string) {
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.getBlockById(id).setInlineRange(0, 0)
  }, id)
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
}
async function selectFrame(page: Page, id: string) {
  await page.locator(`[data-block-id="${id}"] embed-frame-card`).scrollIntoViewIfNeeded()
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.selectBlock(id)
  }, id)
  await expect(page.locator(`[data-block-id="${id}"]`)).toHaveClass(/selected/)
}

test('三种嵌入的五档开关生效，切档保留 iframe 内部状态', async ({page}) => {
  test.setTimeout(60_000)
  const ids = await setup(page)
  const frameButton = page.locator(`[data-block-id="${ids.frames[0]}"]`).frameLocator('iframe').getByRole('button')
  await selectFrame(page, ids.frames[0])
  await frameButton.click()
  for (const name of ['专注内容', '轻量编辑', '图文混排', '布局调整', '精细设计'] as const) {
    await page.getByTestId('editing-experience').getByRole('button', {name, exact: true}).click()
    for (const id of ids.frames) {
      await resetSelection(page, ids.paragraph)
      await selectFrame(page, id)
      await expect(page.locator('.iframe-toolbar')).toBeVisible()
      await expect(page.locator('.iframe-toolbar [aria-label="修改嵌入来源"]')).toBeVisible()
    }
    await expect(page.locator('bc-fixed-toolbar')).toBeVisible()
    await expect(frameButton).toHaveText('clicked')
  }
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {embedToolbar: {enabled: false}}})
  })
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
  await resetSelection(page, ids.paragraph)
  await selectFrame(page, ids.frames[0])
  await page.waitForTimeout(300)
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
  await expect(frameButton).toHaveText('clicked')
})

test('只读嵌入保留重载和外部打开，隐藏编辑操作', async ({page, context}) => {
  const ids = await setup(page)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setExperience('focus')
    doc.toggleReadonly(true)
  })
  for (const id of ids.frames) {
    await selectFrame(page, id)
    await expect(page.locator('.iframe-toolbar')).toBeVisible()
    await expect(page.locator('.iframe-toolbar').getByText('嵌入视图', {exact: true})).toHaveCount(0)
    await expect(page.locator('.iframe-toolbar [aria-label="修改嵌入来源"]')).toHaveCount(0)
    const button = page.locator(`[data-block-id="${id}"]`).frameLocator('iframe').getByRole('button')
    await button.click()
    await selectFrame(page, id)
    await expect.poll(() => page.locator('.iframe-toolbar').evaluate(el =>
      (window as any).ng.getComponent(el).frameBlock().id)).toBe(id)
    await page.locator('.iframe-toolbar [aria-label="重新加载"]').click()
    await expect(button).toHaveText('frame action')
  }
  await context.route('https://juejin.cn/**', route => route.fulfill({body: 'external page'}))
  const popupPromise = page.waitForEvent('popup')
  await page.locator('.iframe-toolbar a[aria-label="外部打开"]').click()
  const popup = await popupPromise
  await popup.waitForLoadState()
  expect(popup.url()).toContain('juejin.cn/post/')
  await popup.close()
})

test('嵌入配置关闭取消待打开任务，低档位可显式覆盖', async ({page}) => {
  const ids = await setup(page)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setExperience('focus')
    doc.selection.selectBlock(id)
    doc.interaction.setOverrides({plugins: {embedToolbar: {enabled: false}}})
    doc.interaction.setOverrides({})
  }, ids.frames[0])
  await page.waitForTimeout(300)
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.configure({experience: 'light', overrides: {plugins: {embedToolbar: {enabled: false}}}})
  })
  await resetSelection(page, ids.paragraph)
  await selectFrame(page, ids.frames[0])
  await page.waitForTimeout(300)
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {embedToolbar: {enabled: true}}})
  })
  await resetSelection(page, ids.paragraph)
  await selectFrame(page, ids.frames[0])
  await expect(page.locator('.iframe-toolbar')).toBeVisible()
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {embedToolbar: {enabled: false}}})
  })
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
})

test('嵌入灰框与八向抓手互斥，并保留 4px 圆角', async ({page}) => {
  test.setTimeout(60_000)
  const ids = await setup(page)
  await page.getByTestId('editing-experience').getByRole('button', {name: '专注内容', exact: true}).click()
  for (const id of ids.frames) {
    await resetSelection(page, ids.paragraph)
    const card = page.locator(`[data-block-id="${id}"] embed-frame-card`)
    const originalSize = await card.boundingBox()
    await card.hover()
    const expectedBorder = await card.evaluate(el => getComputedStyle(el).getPropertyValue('--bc-border-color').trim())
    // Resolve the theme token to the same CSS serialization as computed border colors.
    const resolvedBorder = await card.evaluate((el, value) => {
      const probe = document.createElement('span'); probe.style.color = value; el.append(probe)
      const color = getComputedStyle(probe).color; probe.remove(); return color
    }, expectedBorder)
    await expect(card.locator('shape-resizer')).toBeHidden()
    await expect(card).toHaveCSS('border-top-color', resolvedBorder)
    await expect(card).toHaveCSS('border-top-left-radius', '4px')
    await expect(card.locator('.iframe-wrapper')).toHaveCSS('border-top-left-radius', '4px')
    await expect(card.locator('.iframe-wrapper')).toHaveCSS('overflow', 'hidden')
    await selectFrame(page, id)
    await page.mouse.move(1, 1)
    await expect(card.locator('shape-resizer')).toBeVisible()
    await expect(card.locator('[data-handle]')).toHaveCount(8)
    await expect(card).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
    await expect(card.locator('.shape-resizer__frame')).toHaveCSS('border-top-left-radius', '4px')
    const selectedSize = await card.boundingBox()
    expect(selectedSize!.width).toBe(originalSize!.width)
    expect(selectedSize!.height).toBe(originalSize!.height)
    await expect(page.locator('.iframe-toolbar')).toBeVisible()
  }
  await resetSelection(page, ids.paragraph)
  const first = page.locator(`[data-block-id="${ids.frames[0]}"]`)
  const card = first.locator('embed-frame-card')
  for (const name of ['轻量编辑', '图文混排', '布局调整', '精细设计']) {
    await page.getByTestId('editing-experience').getByRole('button', {name, exact: true}).click()
    await selectFrame(page, ids.frames[0])
    await page.mouse.move(1, 1)
    await expect(card.locator('shape-resizer')).toBeVisible()
    await expect(card.locator('[data-handle]')).toHaveCount(8)
    await expect(card).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
    await expect(card.locator('.shape-resizer__frame')).toHaveCSS('border-top-left-radius', '4px')
  }
  await page.getByTestId('editing-experience').getByRole('button', {name: '专注内容', exact: true}).click()
  await expect(card.locator('shape-resizer')).toBeVisible()
  await expect(card).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({native: {flowMediaControls: false}})
  })
  await expect(card.locator('shape-resizer')).not.toBeVisible()
  await expect(card).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await card.screenshot({path: '/tmp/embed-gray-focus.png'})
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.toggleReadonly(true))
  await expect(card.locator('shape-resizer')).toHaveCount(0)
  await expect(card).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
})
