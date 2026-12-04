import {expect, test, type Page} from '@playwright/test'
import {stubExternalFrameDocuments} from './helpers/external-frames'

async function setup(page: Page, nested = 'text-box') {
  await page.routeWebSocket('**', socket => socket.close())
  await stubExternalFrameDocuments(page)
  await page.goto('/', {waitUntil: 'domcontentloaded'})
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async nested => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const viewport = document.createElement('div')
    viewport.style.cssText = 'position:fixed;inset:40px;overflow:auto;background:white;z-index:20;padding:50px'
    const mount = document.createElement('div')
    viewport.append(mount); document.body.append(viewport)
    const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(), plugins: [],
      readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
    const region = doc.schemas.createSnapshot('render-unit', [{}, {width: 520, height: 300}])
    const paragraph = doc.schemas.createSnapshot('paragraph', ['内容区域正文'])
    const inner = nested === 'render-unit'
      ? doc.schemas.createSnapshot('render-unit', [{}, {width: 280, height: 120}])
      : nested === 'shape' ? doc.schemas.createSnapshot('shape', ['rectangle', '内层正文'])
      : doc.schemas.createSnapshot(nested, ['内层正文', {width: 280, height: 120}])
    if (nested === 'render-unit') inner.children = [doc.schemas.createSnapshot('paragraph', ['内层正文'])]
    region.children = [paragraph, inner]
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [region]}, mount)
    await doc.navigateToBlock(region.id)
    doc.selection.blur(); doc.crud.undoManager.clearHistory()
    ;(window as any).__regionFocusDoc = doc
    return {region: region.id as string, paragraph: paragraph.id as string, inner: inner.id as string}
  }, nested)
}

async function configure(page: Page, experience: string, native = {}) {
  expect(await page.evaluate(({experience, native}) =>
    (window as any).__regionFocusDoc.interaction.configure({experience, overrides: {native}}),
  {experience, native})).toBe(true)
}

test('内容区内部聚焦复用五档抓手配置，保留输入、缩放撤销及只读打印规则', async ({page}, testInfo) => {
  const ids = await setup(page)
  const region = page.locator(`[data-block-id="${ids.region}"]`)
  const text = page.locator(`[data-block-id="${ids.paragraph}"] .edit-container`)
  const resizer = region.locator(':scope > shape-resizer')
  const corners = region.locator(':scope > bc-object-corner-controls')
  await text.click()
  for (const experience of ['focus', 'light', 'mixed', 'layout', 'design']) {
    await configure(page, experience)
    await expect(resizer.locator('.shape-resizer__handle:visible')).toHaveCount(['layout', 'design'].includes(experience) ? 8 : 0)
    if (['layout', 'design'].includes(experience)) {
      await expect(corners).toBeHidden()
      await expect(resizer.locator('.shape-resizer__frame')).toHaveCSS('outline-style', 'dashed')
    }
  }
  await page.keyboard.type('EDIT')
  await expect(text).toContainText('EDIT')
  await expect(region).not.toHaveClass(/selected/)
  await page.screenshot({path: testInfo.outputPath('region-design-focus.png')})
  await configure(page, 'design', {contentResizeHandles: false})
  await expect(resizer).toBeHidden()
  await expect(corners).toHaveCSS('opacity', '1')
  await configure(page, 'design', {layoutControls: false})
  await expect(resizer).toBeHidden()
  await expect(corners).toBeHidden()
  await configure(page, 'mixed', {contentResizeHandles: true, objectFloatingHandles: false})
  await expect(resizer).toBeVisible()
  await expect(corners).toBeHidden()
  await page.evaluate(() => (window as any).__regionFocusDoc.crud.undoManager.clearHistory())
  const before = (await region.boundingBox())!.width
  const handle = (await resizer.locator('[data-handle="east"]').boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 + 40, handle.y + handle.height / 2, {steps: 8})
  await page.mouse.up()
  await expect.poll(async () => (await region.boundingBox())!.width).toBeGreaterThan(before + 20)
  await page.evaluate(() => (window as any).__regionFocusDoc.crud.undoManager.undo())
  await expect.poll(async () => Math.abs((await region.boundingBox())!.width - before)).toBeLessThan(1)
  await configure(page, 'mixed')
  await page.evaluate(id => (window as any).__regionFocusDoc.selection.selectBlock(id), ids.region)
  await expect(resizer).toBeVisible()
  await expect(resizer.locator('.shape-resizer__frame')).toHaveCSS('outline-style', 'solid')
  await page.emulateMedia({media: 'print'})
  await expect(resizer).toBeHidden()
  await page.emulateMedia({media: 'screen'})
  await page.evaluate(() => (window as any).__regionFocusDoc.toggleReadonly(true))
  await expect(resizer).toHaveCount(0)
  await expect(corners).toHaveCount(0)
})

for (const nested of ['text-box', 'word-art', 'shape', 'render-unit']) {
  test(`设计模式聚焦内层 ${nested} 时仅显示最近对象的八向抓手`, async ({page}) => {
    const ids = await setup(page, nested)
    await configure(page, 'design')
    const region = page.locator(`[data-block-id="${ids.region}"]`)
    const inner = page.locator(`[data-block-id="${ids.inner}"]`)
    await inner.locator('.edit-container').first().click()
    await expect(inner.locator('.shape-resizer__handle:visible')).toHaveCount(8)
    await expect(region.locator(':scope > shape-resizer')).toBeHidden()
    await expect(region.locator(':scope > bc-object-corner-controls')).toHaveCSS('opacity', '0')
    await page.locator(`[data-block-id="${ids.paragraph}"] .edit-container`).click()
    await expect(region.locator(':scope > shape-resizer .shape-resizer__handle:visible')).toHaveCount(8)
    await expect(inner.locator('shape-resizer')).toBeHidden()
  })
}
