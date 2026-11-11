import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 1600, height: 1100}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const id = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setExperience('mixed')
    const divider = doc.schemas.createSnapshot('divider', [])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [divider])
    doc.crud.undoManager.clearHistory()
    doc.selection.selectBlock(divider.id)
    return divider.id as string
  })
  await page.getByRole('button', {name: '分割线样式', exact: true}).click()
  await expect(page.locator('app-divider-style-popup')).toBeVisible()
  return id
}

async function setAvailableWidth(page: Page, width: number) {
  // Exercise an embedded editor narrower than the browser, including its 8px
  // overlay margin on both sides. This must not depend on viewport media queries.
  await page.evaluate(width => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    Object.assign(doc.scrollContainer.style, {
      width: `${width + 16}px`, minWidth: `${width + 16}px`, maxWidth: `${width + 16}px`,
      boxSizing: 'border-box',
    })
  }, width)
  await expect.poll(() => page.locator('app-divider-style-popup').evaluate(e =>
    Math.round(e.getBoundingClientRect().width)
  )).toBe(width >= 500 ? 500 : Math.min(width, 300))
}

async function props(page: Page, id: string) {
  return page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    return {...doc.getBlockById(id).props}
  }, id)
}

test('按编辑器可用宽度切换布局，保留设置、焦点和打开的颜色面板', async ({page}) => {
  const id = await setup(page)
  const popup = page.locator('app-divider-style-popup')
  await popup.getByRole('button', {name: '波浪', exact: true}).click()
  await popup.getByRole('radiogroup', {name: '分割线长度', exact: true}).getByText('中', {exact: true}).click()
  await popup.getByRole('radiogroup', {name: '分割线粗细', exact: true}).getByText('常规', {exact: true}).click()
  const opacity = popup.getByRole('slider', {name: '分割线不透明度'})
  await opacity.focus()
  await opacity.press('Home')
  await opacity.press('ArrowRight')
  await expect(popup.locator('output')).toHaveText('15%')
  const before = await props(page, id)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const history = {added: 0, updated: 0}
    ;(window as any).__dividerLayoutHistory = history
    doc.crud.undoManager.on('stack-item-added', () => history.added++)
    doc.crud.undoManager.on('stack-item-updated', () => history.updated++)
  })

  for (const width of [500, 499, 264, 700]) {
    await setAvailableWidth(page, width)
    await expect(popup.locator('.popup')).toHaveCSS('display', width >= 500 ? 'grid' : 'block')
    await expect(opacity).toBeFocused()
    expect(await props(page, id)).toEqual(before)
    const bounds = await popup.evaluate(e => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const panel = e.getBoundingClientRect()
      const container = doc.scrollContainer.getBoundingClientRect()
      const styleButtons = [...e.querySelectorAll('.line-style-item')]
      return {
        inside: panel.left >= container.left + 7 && panel.right <= container.right - 7,
        width: e.clientWidth, scroll: e.scrollWidth,
        columns: new Set(styleButtons.map(button => Math.round(button.getBoundingClientRect().left))).size,
      }
    })
    expect(bounds.inside).toBe(true)
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width)
    expect(bounds.columns).toBe(2)
  }
  await expect(popup.locator('.appearance-panel')).toHaveCSS('width', '180px')
  expect(await page.evaluate(() => (window as any).__dividerLayoutHistory)).toEqual({added: 0, updated: 0})

  await popup.getByRole('button', {name: '打开颜色选择器'}).click()
  const palette = page.locator('.cs-color-picker-panel')
  await expect(palette).toBeVisible()
  await setAvailableWidth(page, 499)
  await expect(palette).toBeVisible()
  await setAvailableWidth(page, 700)
  await palette.getByRole('radio', {name: '#4857E2', exact: true}).click()
  await expect(popup).toBeVisible()
  expect((await props(page, id)).lineColor).toBe('#4857E2')
})

test('宽窄布局均可选择全部样式，调整外观并清除线色', async ({page}) => {
  test.setTimeout(60_000)
  const id = await setup(page)
  const popup = page.locator('app-divider-style-popup')
  const categories = [
    {name: '线型', selector: '.line-style-item', count: 10, preview: '.line'},
    {name: '贴纸胶带', selector: '.pattern-style-item', count: 5, preview: '.pattern-box'},
    {name: '花边', selector: '.pattern-style-item', count: 6, preview: '.edge-box'},
  ]
  for (const width of [700, 299]) {
    await setAvailableWidth(page, width)
    for (const category of categories) {
      await popup.getByRole('radiogroup', {name: '分割线样式类型', exact: true})
        .getByText(category.name, {exact: true}).click()
      const buttons = popup.locator(category.selector)
      await expect(buttons).toHaveCount(category.count)
      await expect(popup.locator('.line-color-options')).toHaveCount(category.name === '贴纸胶带' ? 0 : 1)
      for (const button of await buttons.all()) {
        await button.click()
        await expect(button).toHaveAttribute('aria-pressed', 'true')
        const style = await button.locator(category.preview).evaluate(e =>
          [...e.classList].find(value => !['line', 'pattern-box', 'edge-box'].includes(value)))
        expect((await props(page, id)).style).toBe(style)
        const preview = await button.locator(category.preview).boundingBox()
        expect(preview!.width).toBeGreaterThan(0)
        expect(preview!.height).toBeGreaterThan(0)
      }
    }
    await popup.getByRole('radiogroup', {name: '分割线长度', exact: true}).getByText('短', {exact: true}).click()
    await popup.getByRole('radiogroup', {name: '分割线粗细', exact: true}).getByText('粗', {exact: true}).click()
    expect(await props(page, id)).toEqual(expect.objectContaining({length: 'short', thickness: 'thick'}))
    await popup.getByRole('button', {name: '打开颜色选择器'}).click()
    await page.locator('.cs-color-picker-panel').getByRole('radio', {name: '#4857E2', exact: true}).click()
    await popup.getByRole('button', {name: '打开颜色选择器'}).click()
    await page.locator('.cs-color-picker-panel').getByRole('radio', {name: '清除颜色', exact: true}).click()
    expect((await props(page, id)).lineColor).toBe('')
  }
  await page.evaluate(() => (window as any).ng
    .getComponent(document.querySelector('block-craft-editor')).doc.toggleReadonly(true))
  await expect(popup).toHaveCount(0)
})
