import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page, auto: boolean, wrap: boolean) {
  await page.setViewportSize({width: 1440, height: 1000})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc)
  const ids = await page.evaluate(({auto, wrap}) => {
    const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    const home = (window as any).ng.getComponent(document.querySelector('playground-home'))
    const doc = editor.doc
    const table = doc.schemas.createSnapshot('table', [2, 3])
    table.props.columnSizing = auto ? 'auto' : null
    table.props.colWidths = [210, 210, 210]
    table.children.forEach((row: any, r: number) => row.children.forEach((cell: any, c: number) => {
      cell.children = [doc.schemas.createSnapshot('paragraph', [r === 0 && c === 0 ? [
        {insert: '前'},
        {insert: {image: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="260" height="160"><rect width="260" height="160" fill="#568ab4"/></svg>')},
          attributes: {width: 260, height: 160, ...(wrap ? {wrap: true, side: 'right', x: 0, gap: 12} : {})}},
        {insert: '后续文字用于检查图片聚焦时单元格的布局。'.repeat(2)},
      ] : '普通单元格内容。'.repeat(4)])]
    }))
    const root = doc.schemas.createSnapshot('root', [editor.rootId, [table]])
    home.ensureEditorInitialized(root)
    ;(window as any).__inlineImageTable = {doc, tableId: table.id}
    return {table: table.id}
  }, {auto, wrap})
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('img.bc-inline-image')
    return image?.complete && image.naturalWidth > 0
  })
  await page.evaluate(async () => {
    await document.fonts.ready
    for (let i = 0; i < 4; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  })
  return page.locator(`[data-block-id="${ids.table}"]`)
}

for (const auto of [true, false]) for (const wrap of [false, true]) {
  test(`${auto ? '自动' : '固定'}列宽中${wrap ? '环绕' : '普通'}行内图片聚焦稳定，微移不进入拖动态`, async ({page}, testInfo) => {
    const table = await setup(page, auto, wrap)
    const frame = table.locator('.bc-inline-image-frame')
    const image = await frame.boundingBox()
    if (!image) throw new Error('行内图片不可见')
    const geometry = () => table.evaluate(host => Array.from(host.querySelectorAll('table, tbody > tr > td, .bc-inline-image-frame'))
      .map(element => {const r = element.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]}))
    const before = await geometry()
    const snapshot = await page.evaluate(() => JSON.stringify((window as any).__inlineImageTable.doc.exportSnapshot()))
    const x = image.x + Math.min(40, image.width / 2)
    const y = image.y + 20
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 1, y)
    await expect(frame.locator('inline-image-resizer')).toHaveClass(/visible/)
    await expect(frame).toHaveCSS('outline-width', '1px')
    await expect(page.locator('[data-bc-inline-image-drag-proxy]')).not.toBeVisible()
    await page.mouse.up()
    await expect.poll(geometry).toEqual(before)
    expect(await page.evaluate(() => JSON.stringify((window as any).__inlineImageTable.doc.exportSnapshot()))).toBe(snapshot)
    await expect(frame.locator('.inline-image-resizer__bar-inner').first()).toHaveCSS('transform', 'none')
    const handles = await frame.evaluate(element => {
      const frameRect = element.getBoundingClientRect()
      return Array.from(element.querySelectorAll('.inline-image-resizer__bar-inner')).map(handle => {
        const rect = handle.getBoundingClientRect()
        const points = [[rect.left + .5, rect.top + .5], [rect.right - .5, rect.bottom - .5]]
        return {
          inside: rect.left >= frameRect.left && rect.right <= frameRect.right
            && rect.top >= frameRect.top && rect.bottom <= frameRect.bottom,
          hit: points.every(([x, y]) => !!document.elementFromPoint(x, y)
            ?.closest('.inline-image-resizer__bar')),
        }
      })
    })
    expect(handles).toEqual([{inside: true, hit: true}, {inside: true, hit: true}])

    const grip = await frame.locator('.inline-image-resizer__bar--right .inline-image-resizer__bar-inner').boundingBox()
    if (!grip) throw new Error('图片缩放手柄不可见')
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2 + 20, grip.y + grip.height / 2, {steps: 4})
    const resizeProxy = page.locator('[data-bc-inline-image-resize-proxy]')
    await expect(resizeProxy).toBeVisible()
    await expect(resizeProxy).toHaveCSS('border-top-width', '1px')
    await expect(resizeProxy.locator('[data-bc-inline-image-resize-corner]')).toHaveCount(0)
    await expect.poll(geometry).toEqual(before)
    if (auto && !wrap && testInfo.project.name === 'chromium') {
      await page.screenshot({path: testInfo.outputPath('inline-image-table-resize.png')})
    }
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(resizeProxy).toHaveCount(0)
    expect(await page.evaluate(() => JSON.stringify((window as any).__inlineImageTable.doc.exportSnapshot()))).toBe(snapshot)
    await page.mouse.move(x + 1, y)

    if (!wrap) return
    const toolbar = page.locator('bc-inline-image-toolbar')
    await expect(toolbar).toBeVisible()
    await page.mouse.down()
    await page.mouse.move(x + 35, y + 8, {steps: 4})
    const proxy = page.locator('[data-bc-inline-image-drag-proxy]')
    await expect(proxy).toBeVisible()
    await expect(proxy.locator('[data-bc-inline-image-resizer]')).toHaveCount(0)
    await expect(frame).toHaveCSS('outline-style', 'none')
    await expect(frame.locator('inline-image-resizer')).toBeHidden()
    await expect(toolbar).toBeHidden()
    await expect.poll(geometry).toEqual(before)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(proxy).toHaveCount(0)
    await expect(frame).toHaveCSS('outline-width', '1px')
    await expect(toolbar).toBeVisible()
    expect(await page.evaluate(() => JSON.stringify((window as any).__inlineImageTable.doc.exportSnapshot()))).toBe(snapshot)
    if (auto && testInfo.project.name === 'chromium') {
      await page.screenshot({path: testInfo.outputPath('inline-image-table-focus.png')})
    }
  })
}
