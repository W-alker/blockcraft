import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page) {
  await page.setViewportSize({width: 1440, height: 1000})
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async () => {
    await document.fonts.ready
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const Float = source.plugins.find((plugin: any) => plugin.name === 'float-text-toolbar').constructor
    const viewport = document.createElement('div')
    viewport.id = 'shape-color-fixture'
    viewport.style.cssText = 'position:fixed;left:40px;top:50px;width:1100px;height:800px;overflow:auto;background:white;z-index:20;padding:100px'
    const mount = document.createElement('div')
    viewport.append(mount); document.body.append(viewport)
    const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(),
      plugins: [new Float()], readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
    const shape = doc.schemas.createSnapshot('shape', ['rectangle', [
      {insert: '形状', attributes: {'a:bold': true, 't:px': 28}},
      {insert: '文字', attributes: {'a:italic': true}},
    ]])
    Object.assign(shape.props, {width: 360, height: 140, textFill: '#123456'})
    const childId = shape.children[0].id
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [shape]}, mount)
    doc.root.hostElement.focus({preventScroll: true})
    for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    doc.selection.setSelection({blockId: childId, type: 'text', offset: 0}, {blockId: childId, type: 'text', offset: 2})
    doc.crud.undoManager.stopCapturing()
    source.destroy()
    ;(window as any).__shapeColor = {doc, id: shape.id, childId}
    return {id: shape.id as string, childId: childId as string}
  })
}
async function glyphColors(page: Page, selector: string) {
  return page.locator(selector).evaluateAll(elements => elements.map(element => {
    const css = getComputedStyle(element)
    return {color: css.color, fill: css.getPropertyValue('-webkit-text-fill-color')}
  }))
}
async function showSnapshot(page: Page) {
  await page.locator('playground-home').evaluate(app => {
    const component = (window as any).ng.getComponent(app)
    const {doc} = (window as any).__shapeColor
    component.snapshotViewerSnapshot = doc.model.toSnapshot(doc.rootId)
    component.activeMainTab = 'viewer'
    component.activeViewerMode = 'snapshot'
    component.cdr.detectChanges()
  })
}

test('划词浮动工具栏改色同时更新形状字形和快照，保留其余文字并可撤销重做', async ({page}) => {
  const {id, childId} = await setup(page)
  const read = () => page.evaluate(childId => (window as any).__shapeColor.doc.model.getTextDeltas(childId), childId)
  const before = await read()
  const colorButton = page.locator('.float-text-toolbar bc-float-toolbar-item').filter({has: page.locator('.bc_bianji')})
  await colorButton.click()
  const fontGroup = page.locator('bc-color-picker .bc-color-group').filter({hasText: '字体颜色'})
  await fontGroup.locator('.bc-color-group-list__item').last().click()
  await expect.poll(read).toEqual([
    {insert: '形状', attributes: {'a:bold': true, 't:px': 28, 's:color': '#E03E3E'}},
    before[1],
  ])
  const selector = `#shape-color-fixture [data-block-id="${id}"] c-text`
  await expect.poll(() => glyphColors(page, selector)).toEqual([
    {color: 'rgb(224, 62, 62)', fill: 'rgb(224, 62, 62)'},
    {color: 'rgb(18, 52, 86)', fill: 'rgb(18, 52, 86)'},
  ])
  await expect(page.locator(selector).first()).toHaveCSS('font-weight', '700')
  await expect(page.locator(selector).first()).toHaveCSS('font-size', '28px')
  await showSnapshot(page)
  await expect.poll(() => glyphColors(page, `bc-snapshot-viewer [data-block-id="${id}"] c-text`)).toEqual(await glyphColors(page, selector))
  await page.evaluate(() => (window as any).__shapeColor.doc.crud.undoManager.undo())
  await expect.poll(read).toEqual(before)
  await expect.poll(() => glyphColors(page, selector)).toEqual([
    {color: 'rgb(18, 52, 86)', fill: 'rgb(18, 52, 86)'},
    {color: 'rgb(18, 52, 86)', fill: 'rgb(18, 52, 86)'},
  ])
  await page.evaluate(() => (window as any).__shapeColor.doc.crud.undoManager.redo())
  await expect.poll(() => glyphColors(page, selector)).toEqual([
    {color: 'rgb(224, 62, 62)', fill: 'rgb(224, 62, 62)'},
    {color: 'rgb(18, 52, 86)', fill: 'rgb(18, 52, 86)'},
  ])
})

const paints = [
  {name: '半透明纯色', props: {textFill: '#123456 / 0.4'}, expected: ['rgb(224, 62, 62)', 'rgba(18, 52, 86, 0.4)']},
  {name: '渐变', props: {textFill: 'linear-gradient(90deg, #123456 0%, #654321 100%)'}, expected: ['rgb(224, 62, 62)', 'rgba(0, 0, 0, 0)']},
  {name: '轮廓', props: {textFill: '#123456', textOutline: '1px #445566'}, expected: ['rgb(224, 62, 62)', 'rgb(18, 52, 86)']},
  {name: '阴影', props: {textFill: '#123456', textShadow: '45deg 2px 4px #000000 / 0.25'}, expected: ['rgb(224, 62, 62)', 'rgb(18, 52, 86)']},
  {name: '变形', props: {textFill: '#123456', textTransform: 'slant-left'}, expected: ['rgb(224, 62, 62)', 'rgb(18, 52, 86)']},
  {name: '无填充', props: {textFill: 'none'}, expected: ['rgb(224, 62, 62)', 'rgba(0, 0, 0, 0)']},
]
for (const paint of paints) test(`形状文字${paint.name}保留绘制规则，编辑器与快照字形一致`, async ({page}) => {
  const {id, childId} = await setup(page)
  const before = await page.evaluate(({id, childId, props}) => {
    const {doc} = (window as any).__shapeColor
    doc.crud.transact(() => {
      doc.crud.updateBlockProps(id, props)
      doc.crud.formatText(childId, 0, 2, {'s:color': '#E03E3E'})
    })
    return doc.model.toSnapshot(id)
  }, {id, childId, props: paint.props})
  const selector = `#shape-color-fixture [data-block-id="${id}"] c-text`
  await expect.poll(async () => (await glyphColors(page, selector)).map(item => item.fill)).toEqual(paint.expected)
  const frame = page.locator(`#shape-color-fixture [data-block-id="${id}"] .shape-block__text-frame`)
  if (paint.name === '渐变') await expect(page.locator(selector).last()).toHaveCSS('background-image', /linear-gradient/)
  if (paint.name === '轮廓') await expect(frame).toHaveCSS('-webkit-text-stroke-width', '1px')
  if (paint.name === '阴影') await expect(frame).toHaveCSS('filter', /drop-shadow/)
  if (paint.name === '变形') await expect(frame).toHaveCSS('transform', /matrix/)
  await showSnapshot(page)
  const viewer = `bc-snapshot-viewer [data-block-id="${id}"] c-text`
  await expect.poll(async () => (await glyphColors(page, viewer)).map(item => item.fill)).toEqual(paint.expected)
  expect(await page.evaluate(id => (window as any).__shapeColor.doc.model.toSnapshot(id), id)).toEqual(before)
})
