import {expect, test, type Page} from '@playwright/test'

async function selection(page: Page) {
  return page.evaluate(() => {
    const {doc} = (window as any).__paginationSelection
    const value = doc.selection.value
    return {anchor: value?.anchor?.offset, head: value?.head?.offset, collapsed: value?.collapsed}
  })
}

test('超长段落支持鼠标双向拖选与 Shift 跨页选择，正文保持不变', async ({page}) => {
  await page.setViewportSize({width: 1900, height: 1200})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol)
      && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).ng?.getComponent(
    document.querySelector('block-craft-editor'))?.doc)
  await page.evaluate(async () => {
    await document.fonts.ready
    const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    const home = (window as any).ng.getComponent(document.querySelector('playground-home'))
    const doc = editor.doc
    const pagination = doc.plugins.find((plugin: any) => plugin.name === 'pagination')
    pagination.disable()
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{
      insert: '跨页选择应保留完整正文与原有换行，BlockCraft Mac 测试文本。'.repeat(240),
    }]])
    home.ensureEditorInitialized(doc.schemas.createSnapshot('root', [editor.rootId, [paragraph]]))
    if (!doc.model.exists(paragraph.id)) {
      const count = doc.model.getChildrenIds(doc.rootId).length
      doc.crud.transact(() => {
        doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
        doc.crud.deleteBlocks(doc.rootId, 1, count)
      })
    }
    const release = doc.virtualization.acquireBlockViewLease([paragraph.id])
    ;(window as any).__paginationSelection = {doc, pagination, id: paragraph.id, release}
  })
  await page.waitForFunction(() => {
    const state = (window as any).__paginationSelection
    try { return !!state.doc.getBlockById(state.id) } catch { return false }
  })
  const baseline = await page.evaluate(() => {
    const state = (window as any).__paginationSelection
    state.block = state.doc.getBlockById(state.id)
    state.block.runtime.container.style.cssText = 'width:640px;font-size:16px;line-height:24px'
    state.pagination.updateConfig({
      pageSize: {width: 796, height: 360},
      margins: {top: 24, right: 78, bottom: 24, left: 78},
      pageGap: 24,
      header: undefined,
      footer: undefined,
    })
    state.pagination.enable()
    return JSON.stringify(state.doc.exportSnapshot())
  })
  await expect.poll(() => page.locator('[data-bc-inline-pagination-gap]').count()).toBeGreaterThan(3)

  const points = await page.evaluate(() => {
    const {doc, block} = (window as any).__paginationSelection
    const runtime = block.runtime
    const marker = runtime.container.querySelector('[data-bc-inline-pagination-gap]')
    const next = runtime.scrollBlot.leaves.find((leaf: any) => leaf.domNode === marker.nextElementSibling)
    const cut = runtime.offsetOf(next)
    const glyph = (offset: number) => runtime.modelRangeToClientRects(offset, offset + 1)
      .filter((rect: DOMRect) => rect.width > 0.01).pop()
    block.setInlineRange(cut - 2)
    doc.selection.scrollSelectionIntoView()
    const before = glyph(cut - 2)
    const after = glyph(cut + 2)
    return {cut,
      before: {x: before.x + before.width / 4, y: before.y + before.height / 2},
      after: {x: after.x + after.width * 0.75, y: after.y + after.height / 2},
    }
  })
  for (const point of [points.before, points.after]) {
    expect(point.y).toBeGreaterThan(0)
    expect(point.y).toBeLessThan(1200)
  }

  for (const backwards of [false, true]) {
    const from = backwards ? points.after : points.before
    const to = backwards ? points.before : points.after
    // Collapse the previous range so dragging inside it cannot start native DnD.
    await page.mouse.click(from.x, from.y)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, {steps: 12})
    await page.mouse.up()
    await expect.poll(async () => {
      const value = await selection(page)
      return !value.collapsed && Math.min(value.anchor, value.head) < points.cut
        && Math.max(value.anchor, value.head) > points.cut
        && (backwards ? value.head < value.anchor : value.head > value.anchor)
    }).toBe(true)
  }

  for (const backwards of [false, true]) {
    const start = points.cut + (backwards ? 1 : -1)
    const caret = await page.evaluate(offset => {
      const {doc, block} = (window as any).__paginationSelection
      block.setInlineRange(offset)
      doc.selection.scrollSelectionIntoView()
      const rect = block.runtime.modelRangeToClientRects(offset, offset + 1)
        .filter((rect: DOMRect) => rect.width > 0.01).pop()
      return {x: rect.x + rect.width / 4, y: rect.y + rect.height / 2}
    }, start)
    await page.mouse.click(caret.x, caret.y)
    await expect.poll(async () => (await selection(page)).collapsed).toBe(true)
    const anchor = (await selection(page)).anchor
    expect(backwards ? anchor > points.cut : anchor < points.cut).toBe(true)
    for (let step = 1; step <= 3; step++) {
      await page.keyboard.press(backwards ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
      await expect.poll(() => selection(page)).toEqual({
        anchor, head: anchor + (backwards ? -step : step), collapsed: false,
      })
    }
  }

  const snapshot = await page.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const state = (window as any).__paginationSelection
    const snapshot = JSON.stringify(state.doc.exportSnapshot())
    state.release()
    return snapshot
  })
  expect(snapshot).toBe(baseline)
})
