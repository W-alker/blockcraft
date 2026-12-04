import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 1600, height: 1000}})

async function initializeRange(page: Page, cross: boolean, padding = 0) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async ({cross, padding}) => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const blocks = [
      ...Array.from({length: padding}, () => doc.schemas.createSnapshot('paragraph', [''])),
      doc.schemas.createSnapshot('paragraph', ['First selected line\nSecond selected line\nThird selected line\nLast selected line']),
      doc.schemas.createSnapshot('paragraph', ['Another selected paragraph']),
    ]
    doc.crud.insertBlockSnapshots(doc.rootId, 0, blocks)
    doc.crud.deleteBlocks(doc.rootId, blocks.length, doc.model.getChildrenIds(doc.rootId).length - blocks.length)
    await doc.navigateToBlock(blocks[0].id)
    doc.interaction.setExperience('light')
    const first = blocks[padding].id
    const last = cross ? blocks[padding + 1].id : first
    const start = {blockId: first, type: 'text', offset: 0}
    const end = {blockId: last, type: 'text', offset: cross ? 5 : 70}
    // 跨段反向选择也应在上方不足时退到整个选区下方。
    doc.selection.replay({anchor: cross ? end : start, head: cross ? start : end, commonParent: doc.rootId})
    return {first, last, selection: doc.selection.value.toJSON()}
  }, {cross, padding})
}

for (const cross of [false, true]) {
  test(`${cross ? '跨段反向' : '单段多行'}选区顶部空间不足时，浮层避开全部选中文字`, async ({page}) => {
    const fixture = await initializeRange(page, cross)
    const toolbar = page.locator('.float-text-toolbar')
    await expect(toolbar).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const rect = doc.selection.getSelectionRect()
      const toolbar = document.querySelector('.float-text-toolbar')!.getBoundingClientRect()
      return Math.abs(toolbar.top - rect.bottom - 8)
    })).toBeLessThan(2)
    expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
      .doc.selection.value.toJSON())).toEqual(fixture.selection)
  })
}

test('选区浮层随文字重排和祖先滚动重新测量，保持原选区', async ({page}) => {
  const fixture = await initializeRange(page, false, 8)
  fixture.selection = await page.evaluate(first => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.getBlockById(first).setInlineRange(45, 25)
    return doc.selection.value.toJSON()
  }, fixture.first)
  const toolbar = page.locator('.float-text-toolbar')
  await expect(toolbar).toBeVisible()
  // 文本在同一个段落内折行；旧的 block-relative offset 不会随文字重排改变。
  await page.evaluate(first => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const block = doc.getBlockById(first)
    block.containerElement.style.width = '100px'
    doc.scrollContainer.scrollTop += 12
    window.dispatchEvent(new Event('resize'))
  }, fixture.first)
  await expect.poll(() => page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const rect = doc.selection.getSelectionRect()
    const toolbar = document.querySelector('.float-text-toolbar')!.getBoundingClientRect()
    return Math.abs(toolbar.bottom - rect.top + 8)
  })).toBeLessThan(2)
  expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    .doc.selection.value.toJSON())).toEqual(fixture.selection)
})

test('浮层打开后连续缩放，实时贴近选区且不重建浮层', async ({page}) => {
  const fixture = await initializeRange(page, false, 8)
  const toolbar = page.locator('.float-text-toolbar')
  await expect(toolbar).toBeVisible()
  const original = await toolbar.elementHandle()
  for (const scale of [0.75, 1.25, 1]) {
    await page.evaluate(scale => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
      .doc.viewScale.setScale(scale), scale)
    await expect.poll(() => page.evaluate(() => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const range = doc.selection.getSelectionRect()
      const toolbar = document.querySelector('.float-text-toolbar')!.getBoundingClientRect()
      return Math.max(Math.abs(toolbar.bottom - range.top + 8), Math.abs(toolbar.left - range.left))
    })).toBeLessThan(2)
    expect(await original!.evaluate(element => element.isConnected)).toBe(true)
  }
  expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    .doc.selection.value.toJSON())).toEqual(fixture.selection)
})

test('代码颜色浮层跟随代码块内部滚动', async ({page}) => {
  await initializeRange(page, false, 8)
  const id = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const code = doc.schemas.createSnapshot('code', [Array.from({length:30}, () => 'const line = 1;').join('\n')])
    doc.crud.insertBlockSnapshots(doc.rootId, 8, [code])
    await doc.navigateToBlock(code.id)
    const block = doc.getBlockById(code.id)
    const scroller = block.containerElement.parentElement
    scroller.style.height = '120px'
    scroller.style.overflow = 'auto'
    block.setInlineRange(20, 8)
    doc.plugins.find((plugin: any) => plugin.name === 'text-marker-toolbar').openToolbar()
    return code.id
  })
  await expect(page.locator('.text-marker-toolbar')).toBeVisible()
  const scrollTop = await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const scroller = doc.getBlockById(id).containerElement.parentElement
    scroller.scrollTop += 12
    return scroller.scrollTop
  }, id)
  expect(scrollTop).toBe(12)
  await expect.poll(() => page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const range = doc.selection.getSelectionRect()
    const toolbar = document.querySelector('.text-marker-toolbar')!.getBoundingClientRect()
    return Math.abs(toolbar.bottom - range.top + 8)
  })).toBeLessThan(2)
})

test('跨段选区结束于下一段开头时，文字浮层贴近实际选中文字', async ({page}) => {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const ids = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const blocks = [
      doc.schemas.createSnapshot('bullet', ['文档权限梳理与对接。收口角色、继承和操作权限矩阵。']),
      doc.schemas.createSnapshot('bullet', ['文档用户行为收藏。统一文档和文件夹的点赞、收藏、关注记录。']),
      doc.schemas.createSnapshot('bullet', ['空间操作审计。明确空间操作的记录范围，支持查询与追溯。']),
      doc.schemas.createSnapshot('paragraph', ['上线清单', {heading: 1}]),
    ]
    // 留出反向选区上方的空间，避免触发工具栏的视口边界回退。
    const padding = Array.from({length: 3}, () => doc.schemas.createSnapshot('paragraph', ['']))
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [...padding, ...blocks])
    await doc.navigateToBlock(padding[0].id)
    doc.interaction.setExperience('light')
    return blocks.map((block: any) => block.id)
  })

  for (const backward of [false, true]) for (const endOffset of [0, 1]) {
    const geometry = await page.evaluate(({ids, endOffset, backward}) => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const start = {blockId: ids[0], type: 'text', offset: 0}
      const end = {blockId: ids[3], type: 'text', offset: endOffset}
      doc.selection.replay({anchor: backward ? end : start, head: backward ? start : end, commonParent: doc.rootId})
      const native = document.getSelection()!.getRangeAt(0)
      // 避让整个原生选区（包括完整段落的行框），不只避让首尾字形的墨迹框。
      const measure = native.cloneRange()
      if (endOffset === 0) measure.setEndBefore(doc.getBlockById(ids[3]).hostElement)
      const rect = measure.getBoundingClientRect()
      const nativeEnd = native.endContainer
      const nativeEndOffset = native.endOffset
      const excludedTop = doc.getBlockById(ids[3]).hostElement.getBoundingClientRect().top
      const measured = Array.from(doc.selection.getSelectionRects()) as DOMRect[]
      doc.selection.getSelectionRect()
      return {
        top: rect.top, bottom: rect.bottom,
        selection: doc.selection.value.toJSON(), direction: doc.selection.value.direction,
        includesNextParagraph: measured.some(r => r.height > 0 && r.top >= excludedTop),
        nativeUnchanged: native.endContainer === nativeEnd && native.endOffset === nativeEndOffset,
      }
    }, {ids, endOffset, backward})
    const toolbar = page.locator('.float-text-toolbar')
    await expect(toolbar).toBeVisible()
    expect(geometry.direction).toBe(backward ? 'backward' : 'forward')
    expect(geometry.includesNextParagraph).toBe(endOffset > 0)
    expect(geometry.nativeUnchanged).toBe(true)
    // Firefox's inline wrapper and glyph boxes can differ by a pixel.
    await expect.poll(async () => {
      const bounds = (await toolbar.boundingBox())!
      return Math.abs(backward ? bounds.y + bounds.height - (geometry.top - 8) : bounds.y - (geometry.bottom + 8))
    }).toBeLessThan(2)
    expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
      .doc.selection.value.toJSON())).toEqual(geometry.selection)
  }
})
