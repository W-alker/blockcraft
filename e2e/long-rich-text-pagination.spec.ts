import {expect, test} from '@playwright/test'

for (const scale of [1, 1.25]) {
  test(`长富文本在 ${scale * 100}% 缩放下以完整视觉行分页`, async ({page}) => {
    // Keep this reproduction isolated from collaboration and remote data.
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
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.evaluate(scale => {
      const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
      const home = (window as any).ng.getComponent(document.querySelector('playground-home'))
      const doc = editor.doc
      const pagination = doc.plugins.find((plugin: any) => plugin.name === 'pagination')
      pagination.disable()
      const unit = [
        {insert: 'Blockcraft 2.0 Playground：'},
        {insert: '用真实 block 组合', attributes: {'a:bold': true}},
        {insert: ' 展示正式编辑器需要覆盖的内容结构，包括 '},
        {insert: {mention: 'Alice Chen'}, attributes: {mentionId: 'user_alice', mentionType: 'user'}},
        {insert: '、'},
        {insert: '产品文档', attributes: {'a:link': 'https://blockcraft.dev/docs'}},
        {insert: ' 和行内公式 '},
        {insert: {latex: 'E=mc^2'}},
        {insert: '。'},
      ]
      const paragraph = doc.schemas.createSnapshot('paragraph', [
        Array.from({length: 100}, () => unit).flat(),
      ])
      const root = doc.schemas.createSnapshot('root', [editor.rootId, [paragraph]])
      home.ensureEditorInitialized(root)
      // The playground may have initialized its demo before this test gets
      // control. Replace that isolated fixture through CRUD in either case.
      if (!doc.model.exists(root.children[0].id)) {
        const previousCount = doc.model.getChildrenIds(doc.rootId).length
        doc.crud.transact(() => {
          doc.crud.insertBlockSnapshots(doc.rootId, 0, root.children)
          doc.crud.deleteBlocks(doc.rootId, 1, previousCount)
        })
      }
      const releaseView = doc.virtualization.acquireBlockViewLease([root.children[0].id])
      doc.viewScale.attach(home.documentScaleSurface)
      doc.viewScale.setScale(scale)
      ;(window as any).__richPagination = {doc, pagination, blockId: root.children[0].id, releaseView}
    }, scale)
    await page.waitForFunction(() => {
      const state = (window as any).__richPagination
      try { return !!state.doc.getBlockById(state.blockId) } catch { return false }
    })
    await page.evaluate(() => {
      const state = (window as any).__richPagination
      state.block = state.doc.getBlockById(state.blockId)
      state.block.runtime.container.style.cssText = 'width:640px;font-size:16px;line-height:24px'
    })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))

    const natural = await page.evaluate(() => {
      const {doc, block} = (window as any).__richPagination
      const runtime = block.runtime
      const glyphRects = (offset: number): DOMRect[] => runtime
        .modelRangeToClientRects(offset, offset + 1)
        .filter((rect: DOMRect) => rect.width > 0.01)
      const points = runtime._measurePaginationLineStarts(256)
      const invalid = points.filter((point: {offset: number}) => {
        const previous = glyphRects(point.offset - 1).pop()
        const current = glyphRects(point.offset)[0]
        if (!previous || !current) return false
        return Math.min(previous.bottom, current.bottom) - Math.max(previous.top, current.top)
          > Math.min(previous.height, current.height) * 0.5
      }).map((point: {offset: number}) => point.offset)
      return {invalid, count: points.length, snapshot: JSON.stringify(doc.exportSnapshot())}
    })
    expect(natural.count).toBeGreaterThan(64)
    expect(natural.invalid).toEqual([])

    await page.evaluate(() => {
      const {pagination} = (window as any).__richPagination
      pagination.updateConfig({
        pageSize: {width: 796, height: 600},
        margins: {top: 48, right: 78, bottom: 48, left: 78},
        pageGap: 24,
        header: undefined,
        footer: undefined,
      })
      pagination.enable()
    })
    await expect.poll(() => page.locator('[data-bc-inline-pagination-gap]').count())
      .toBeGreaterThan(2)

    const projected = await page.evaluate(() => {
      const {doc, block, pagination} = (window as any).__richPagination
      const runtime = block.runtime
      const markers = Array.from(runtime.container.querySelectorAll(
        '[data-bc-inline-pagination-gap]',
      )) as HTMLElement[]
      const left = runtime.container.getBoundingClientRect().left
      const shifted = markers.map(marker => {
        const sibling = marker.nextElementSibling
        const targetNode = sibling?.hasAttribute('data-bc-inline-page-slice')
          ? sibling.firstElementChild
          : sibling
        const next = runtime.scrollBlot.leaves.find((leaf: any) => leaf.domNode === targetNode)
        const offset = next ? runtime.offsetOf(next) : -1
        const glyph = runtime.modelRangeToClientRects(offset, offset + 1)
          .find((rect: DOMRect) => rect.width > 0.01)
        return {offset, x: glyph.x - left}
      })
      // Compare the chosen offsets with canonical layout, independent of the
      // sampler's limit and of authored Embed margins at a genuine line start.
      pagination.disable()
      try {
        const canonicalLeft = runtime.container.getBoundingClientRect().left
        const boundaries = shifted.map(boundary => {
          const previous = runtime.modelRangeToClientRects(boundary.offset - 1, boundary.offset)
            .filter((rect: DOMRect) => rect.width > 0.01).pop()
          const current = runtime.modelRangeToClientRects(boundary.offset, boundary.offset + 1)
            .find((rect: DOMRect) => rect.width > 0.01)
          const overlap = Math.min(previous.bottom, current.bottom) - Math.max(previous.top, current.top)
          return {...boundary, expectedX: current.x - canonicalLeft,
            splitsLine: overlap > Math.min(previous.height, current.height) * 0.5}
        })
        return {boundaries, snapshot: JSON.stringify(doc.exportSnapshot())}
      } finally {
        pagination.enable()
      }
    })
    expect(projected.snapshot).toBe(natural.snapshot)
    for (const boundary of projected.boundaries) {
      expect(boundary.splitsLine, JSON.stringify(boundary)).toBe(false)
      expect(boundary.x, JSON.stringify(boundary)).toBeCloseTo(boundary.expectedX, 1)
    }
    await page.evaluate(() => (window as any).__richPagination.releaseView())
  })
}
