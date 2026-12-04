import {expect, test, type Page} from '@playwright/test'

async function frames(page: Page, count = 8) {
  return page.evaluate(async count => {
    const state = (window as any).__paginationInputScroll
    const samples: number[] = []
    for (let index = 0; index < count; index++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      samples.push(state.viewport.scrollTop)
    }
    return samples
  }, count)
}

async function setup(page: Page, sparse: boolean, scale: number) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol)
      && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.evaluate(async ({sparse, scale}) => {
    await document.fonts.ready
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const paragraph = (text: string) => source.schemas.createSnapshot('paragraph', [text, {lh: 1.65}])
    const long = paragraph('跨页长段落的页缝不能影响后续单元格输入的位置。\n'.repeat(150))
    const heading = paragraph('让每一次讨论都有结果')
    const table = source.schemas.createSnapshot('table', [2, 2])
    delete table.props.columnSizing
    table.props.colWidths = [140, 380]
    table.children.forEach((row: any, index: number) => {
      row.props.height = 42
      row.children.forEach((cell: any, column: number) => {
        cell.props.verticalAlign = 'top'
        const block = paragraph(column ? '' : index ? '参与成员' : '会议主题')
        block.props.psa = 0
        if (column) block.meta = {plh: '记录人 · 协作伙伴', plhMode: 'always'}
        cell.children = [block]
      })
    })
    const target = table.children[1].children[1].children[0].id
    const snapshot = source.schemas.createSnapshot('root', [paragraph('').id, [
      long, source.schemas.createSnapshot('page-divider', []), heading, table, paragraph('讨论要点'),
    ]])
    const viewport = document.createElement('div')
    viewport.style.cssText = 'position:fixed;inset:30px auto auto 20px;width:1100px;height:680px;overflow:auto;background:white;z-index:100'
    const mount = document.createElement('div')
    viewport.append(mount)
    document.body.append(viewport)
    const Plugin = source.plugins.find((plugin: any) => plugin.name === 'pagination').constructor
    const pagination = new Plugin({
      enabled: false, experimentalSparseView: sparse, pageSize: 'A4',
      margins: {top: 72, right: 72, bottom: 72, left: 72}, pageGap: 24,
    })
    const doc = new source.constructor({
      ...source.config, yDoc: new source.yDoc.constructor(), docId: snapshot.id,
      plugins: [pagination], readonly: false, scrollContainer: viewport,
      virtualization: {enabled: true, overscanViewports: 1, retainedViewLimit: 12},
    })
    doc.initBySnapshot(snapshot, mount)
    doc.viewScale.attach(mount)
    doc.viewScale.setScale(scale)
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    pagination.enable()
    await doc.navigateToBlock(target)
    doc.selection.setCursorAt(doc.getBlockById(target), 0)
    ;(window as any).__paginationInputScroll = {doc, pagination, viewport, mount, target, long: long.id}
  }, {sparse, scale})
  await expect.poll(() => page.locator('[data-bc-inline-pagination-gap]').count()).toBeGreaterThan(2)
  await frames(page)
  return page.evaluate(() => {
    const {doc, viewport, target} = (window as any).__paginationInputScroll
    const block = doc.getBlockById(target)
    viewport.scrollTop += block.hostElement.getBoundingClientRect().top
      - viewport.getBoundingClientRect().top - 440
    doc.crud.undoManager.clearHistory()
    return viewport.scrollTop
  })
}

for (const {sparse, scale} of [
  {sparse: true, scale: .75}, {sparse: true, scale: 1}, {sparse: true, scale: 1.25},
  {sparse: false, scale: 1},
]) {
  test(`${sparse ? '稀疏' : '完整'}分页 ${scale * 100}%：前文跨页时输入和撤销保持视口`, async ({page}, testInfo) => {
    test.setTimeout(60_000)
    const initialScroll = await setup(page, sparse, scale)
    await frames(page)
    const text = '阿达撒'
    if (testInfo.project.name === 'chromium') {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.imeSetComposition', {text: 'queren', selectionStart: 6, selectionEnd: 6})
      await cdp.send('Input.insertText', {text})
      await cdp.detach()
    } else {
      // These engines expose no native IME automation; exercise the same
      // framework lifecycle and DOM rerender, without claiming system IME QA.
      await page.evaluate(text => {
        const {doc, target} = (window as any).__paginationInputScroll
        const host = doc.getBlockById(target).containerElement
        host.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, cancelable: true}))
        host.dispatchEvent(new CompositionEvent('compositionend', {data: text, bubbles: true, cancelable: true}))
      }, text)
    }
    const afterComposition = await frames(page, 12)
    expect(Math.max(...afterComposition.map(value => Math.abs(value - initialScroll)))).toBeLessThanOrEqual(2)
    const result = await page.evaluate(() => {
      const {doc, target} = (window as any).__paginationInputScroll
      const block = doc.getBlockById(target)
      const native = getSelection()!
      return {
        text: block.textContent(), modelOffset: doc.selection.value.head.offset,
        nativeOffset: block.runtime.domPointToModel(native.focusNode, native.focusOffset),
      }
    })
    expect(result).toEqual({text, modelOffset: text.length, nativeOffset: text.length})

    await page.keyboard.insertText('ABC')
    expect(Math.max(...(await frames(page)).map(value => Math.abs(value - initialScroll)))).toBeLessThanOrEqual(2)
    await page.evaluate(() => (window as any).__paginationInputScroll.doc.crud.undoManager.stopCapturing())
    await page.keyboard.press('Enter')
    const afterEnter = await frames(page)
    const newline = await page.evaluate(() => {
      const {doc, viewport} = (window as any).__paginationInputScroll
      const block = doc.getBlockById(doc.selection.value.head.blockId)
      const rect = block.containerElement.getBoundingClientRect()
      const bounds = viewport.getBoundingClientRect()
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom
    })
    expect(newline).toBe(true)
    // Full pagination retains native browser anchoring on Enter. Its existing
    // contract is a visible caret; only the sparse owner promises this anchor.
    if (sparse) expect(Math.max(...afterEnter.map(value => Math.abs(value - initialScroll)))).toBeLessThanOrEqual(2)
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    const afterUndo = await frames(page)
    if (sparse) expect(Math.max(...afterUndo.map(value => Math.abs(value - initialScroll)))).toBeLessThanOrEqual(2)
    expect(await page.evaluate(() => {
      const {doc, target} = (window as any).__paginationInputScroll
      return {text: doc.model.getTextDeltas(target).map((delta: any) => delta.insert).join(''),
        blockId: doc.selection.value.head.blockId, offset: doc.selection.value.head.offset}
    })).toEqual({text: text + 'ABC', blockId: await page.evaluate(() => (window as any).__paginationInputScroll.target),
      offset: text.length + 3})
    await page.evaluate(() => {
      const {doc, viewport} = (window as any).__paginationInputScroll
      doc.destroy()
      viewport.remove()
    })
  })
}
