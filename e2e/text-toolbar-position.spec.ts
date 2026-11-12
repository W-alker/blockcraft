import {expect, test} from '@playwright/test'

test.use({viewport: {width: 1600, height: 1000}})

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
      const block = doc.getBlockById(ids[backward ? 0 : endOffset === 0 ? 2 : 3])
      const text = block.containerElement.querySelector('c-text').firstChild
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, backward ? 1 : endOffset === 0 ? text.length : endOffset)
      const rect = range.getBoundingClientRect()
      const native = document.getSelection()!.getRangeAt(0)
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
