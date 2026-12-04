import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page, contentSelection = false) {
  await page.setViewportSize({width: 1440, height: 1000})
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async contentSelection => {
    await document.fonts.ready
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const viewport = document.createElement('div')
    viewport.id = 'word-color-fixture'
    viewport.style.cssText = 'position:fixed;left:40px;top:50px;width:1100px;height:800px;overflow:auto;background:white;z-index:20;padding:90px'
    const mount = document.createElement('div')
    viewport.append(mount); document.body.append(viewport)
    const Format = source.plugins.find((plugin: any) => plugin.name === 'object-format-toolbar').constructor
    const plugin = new Format()
    const doc = new source.constructor({...source.config, currentUserId: 'word-color-test', yDoc: new source.yDoc.constructor(),
      plugins: [plugin], readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
    const box = doc.schemas.createSnapshot('text-box', [[
      {insert: '白色', attributes: {'s:color': '#FFFFFF', 'a:bold': true, 't:px': 28}},
      {insert: '蓝色', attributes: {'s:color': '#1677AA', 'a:italic': true, 't:ff': 'times'}},
    ], {width: 340, height: 140, textFill: '#E5484D'}])
    const childId = box.children[0].id
    box.children[0].props.textDefaults = {'s:color': '#1677AA', 'a:italic': true}
    const untouched = doc.schemas.createSnapshot('text-box', ['其他文本框', {width: 240, height: 100, textFill: '#123456'}])
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [box, untouched]}, mount)
    if (contentSelection) doc.interaction.setExperience('design')
    doc.root.hostElement.focus({preventScroll: true})
    for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (contentSelection) doc.selection.setSelection({blockId: childId, type: 'text', offset: 0}, {blockId: childId, type: 'text', offset: 2})
    else doc.selection.selectBlock(box.id)
    source.destroy()
    doc.crud.undoManager.stopCapturing()
    ;(window as any).__wordColor = {doc, plugin, id: box.id, childId, untouched: untouched.id}
    return {id: box.id as string, childId: childId as string, untouched: untouched.id as string}
  }, contentSelection)
}
const toolbar = (page: Page) => page.locator('bc-object-format-toolbar')
const picker = (page: Page) => toolbar(page).locator('[data-object-format-section="text-effects"] cs-color-picker').first()
async function openAppearance(page: Page) {
  const text = toolbar(page).getByRole('button', {name: '文本选项', exact: true})
  if (await text.getAttribute('aria-expanded') !== 'true') await text.click()
  await toolbar(page).getByText('外观', {exact: true}).click()
}
async function pick(page: Page, color: string) {
  await picker(page).getByRole('button').click()
  await page.getByRole('radio', {name: color, exact: true}).first().click()
  await expect(page.locator('#word-color-fixture .blockcraft-cursor')).toHaveCount(0)
}
const snapshot = (page: Page) => page.evaluate(() => {
  const {doc, id} = (window as any).__wordColor
  return doc.model.toSnapshot(id)
})

test('整框改色统一已有行内颜色，同色重选有效，保留其他格式且原子撤销重做', async ({page}) => {
  const {id, childId, untouched} = await setup(page)
  const before = await snapshot(page)
  const otherBefore = await page.evaluate(id => (window as any).__wordColor.doc.model.toSnapshot(id), untouched)
  await openAppearance(page)
  await expect(toolbar(page)).toContainText('字体颜色（混合）')
  await pick(page, '#E5484D')
  const box = page.locator(`#word-color-fixture [data-block-id="${id}"]`)
  await expect(box.locator('c-text').first()).toHaveCSS('color', 'rgb(229, 72, 77)')
  await expect(box.locator('c-text').last()).toHaveCSS('color', 'rgb(229, 72, 77)')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children).toEqual(before.children[0].children.map((delta: any) => {
    const {'s:color': _color, ...attributes} = delta.attributes
    return {...delta, attributes}
  }))
  expect(after.children[0].props.textDefaults).toEqual({'a:italic': true})
  await expect(box.locator('c-text').first()).toHaveCSS('font-weight', '700')
  await expect(box.locator('c-text').first()).toHaveCSS('font-size', '28px')
  expect(await page.evaluate(id => (window as any).__wordColor.doc.model.toSnapshot(id), untouched)).toEqual(otherBefore)
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.redo())
  expect(await snapshot(page)).toEqual(after)
  await page.evaluate(async () => {
    const {doc, id} = (window as any).__wordColor
    doc.root.hostElement.focus({preventScroll: true})
    for (let i = 0; i < 2; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    doc.selection.selectBlock(id)
  })
  await openAppearance(page)
  // A later inline command still takes precedence; the inspector reads the mixture.
  await page.evaluate(childId => (window as any).__wordColor.doc.crud.formatText(childId, 0, 2, {'s:color': '#FFFFFF'}), childId)
  await expect(box.locator('c-text').first()).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(toolbar(page)).toContainText('字体颜色（混合）')
})

test('框内文字选区改色只修改所选文字，保留文本框默认色和其他文字', async ({page}) => {
  const {id} = await setup(page, true)
  const before = await snapshot(page)
  await openAppearance(page)
  await expect(picker(page)).toContainText(/ffffff/i)
  await pick(page, '#E5484D')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[0].attributes).toEqual({...before.children[0].children[0].attributes, 's:color': '#E5484D'})
  expect(after.children[0].children[1]).toEqual(before.children[0].children[1])
  const box = page.locator(`#word-color-fixture [data-block-id="${id}"]`)
  await expect(box.locator('c-text').first()).toHaveCSS('color', 'rgb(229, 72, 77)')
  await expect(box.locator('c-text').last()).toHaveCSS('color', 'rgb(22, 119, 170)')
  await expect(picker(page)).toContainText(/e5484d/i)
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(() => {
    const selection = (window as any).__wordColor.doc.selection.value
    return {start: selection?.start.offset, end: selection?.end.offset}
  })).toEqual({start: 0, end: 2})
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.redo())
  expect(await snapshot(page)).toEqual(after)
})

test('含锁定文字的框整框命令跳过，目标变化后旧命令不能写入', async ({page}) => {
  const {id, childId, untouched} = await setup(page)
  await page.evaluate(({id, childId}) => {
    const {doc} = (window as any).__wordColor
    doc.crud.updateBlockProps(id, {textFill: '#123456'})
    doc.setBlockReadonly(childId, true)
  }, {id, childId})
  const before = await snapshot(page)
  await openAppearance(page)
  await pick(page, '#E5484D')
  const after = await snapshot(page)
  expect(after).toEqual(before)
  await page.evaluate(id => {
    const {doc} = (window as any).__wordColor
    doc.selection.selectBlock(id)
  }, untouched)
  const original = await snapshot(page)
  await page.evaluate(() => {
    const {plugin, id} = (window as any).__wordColor
    // Keep the stale command's target ID to exercise the model ownership guard.
    plugin.activeIds = [id]
    plugin.applyPatch({}, '#E5484D')
  })
  expect(await snapshot(page)).toEqual(original)
})

test('面板聚焦期间插入文字后，改色仍跟随原文字的相对选区', async ({page}) => {
  const {childId} = await setup(page, true)
  await openAppearance(page)
  await picker(page).getByRole('button').click()
  await page.evaluate(childId => {
    const {doc} = (window as any).__wordColor
    doc.crud.applyTextDelta(childId, [{insert: '前'}])
  }, childId)
  const before = await snapshot(page)
  await page.getByRole('radio', {name: '#E5484D', exact: true}).first().click()
  const after = await snapshot(page)
  expect(after.children[0].children.map((delta: any) => [delta.insert, delta.attributes?.['s:color'] ?? null]))
    .toEqual([['前', null], ['白色', '#E5484D'], ['蓝色', '#1677AA']])
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(() => {
    const selection = (window as any).__wordColor.doc.selection.value
    return {start: selection?.start.offset, end: selection?.end.offset}
  })).toEqual({start: 1, end: 3})
})

test('光标态只更新待输入颜色，不改已有文字或框默认色', async ({page}) => {
  const {childId} = await setup(page, true)
  await page.evaluate(childId => {
    const {doc} = (window as any).__wordColor
    doc.selection.setSelection({blockId: childId, type: 'text', offset: 2})
  }, childId)
  const before = await snapshot(page)
  await openAppearance(page)
  await pick(page, '#E5484D')
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(childId => (window as any).__wordColor.doc.inputManger.peekNextInsertAttrs({blockId: childId, index: 2})?.['s:color'], childId)).toBe('#E5484D')
  await expect(picker(page)).toContainText(/e5484d/i)
  await page.keyboard.type('X')
  const afterTyping = await snapshot(page)
  expect(afterTyping.props).toEqual(before.props)
  expect(afterTyping.children[0].children.map((delta: any) => [delta.insert, delta.attributes?.['s:color'] ?? null]))
    .toEqual([['白色', '#FFFFFF'], ['X', '#E5484D'], ['蓝色', '#1677AA']])
})

test('空段落的颜色标记随整框命令更新，其他默认字符格式保留', async ({page}) => {
  const {childId} = await setup(page)
  await page.evaluate(async childId => {
    const {doc, id} = (window as any).__wordColor
    doc.crud.applyTextDelta(childId, [{delete: doc.model.getTextLength(childId)}])
    doc.root.hostElement.focus({preventScroll: true})
    for (let i = 0; i < 2; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    doc.selection.selectBlock(id)
    doc.crud.undoManager.stopCapturing()
  }, childId)
  const before = await snapshot(page)
  await openAppearance(page)
  await expect(picker(page)).toContainText(/1677aa/i)
  await pick(page, '#E5484D')
  const after = await snapshot(page)
  expect(after.children[0].children).toEqual([])
  expect(after.children[0].props.textDefaults).toEqual({'a:italic': true})
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
})

test('字体阴影保留行内颜色，局部改色可撤销重做且预览一致', async ({page}) => {
  const {id} = await setup(page, true)
  await page.evaluate(id => (window as any).__wordColor.doc.crud.updateBlockProps(id, {textShadow: '45deg 2px 4px #000000 / 0.25'}), id)
  const box = page.locator(`#word-color-fixture [data-block-id="${id}"]`)
  const first = box.locator('c-text').first()
  const last = box.locator('c-text').last()
  await expect(first).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(last).toHaveCSS('color', 'rgb(22, 119, 170)')
  await expect(first).not.toHaveCSS('text-shadow', 'none')
  const before = await snapshot(page)
  await openAppearance(page)
  await pick(page, '#E5484D')
  await expect(first).toHaveCSS('color', 'rgb(229, 72, 77)')
  await expect(first).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await expect(last).toHaveCSS('color', 'rgb(22, 119, 170)')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[1]).toEqual(before.children[0].children[1])
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  await expect(first).toHaveCSS('color', 'rgb(255, 255, 255)')
  await page.evaluate(() => (window as any).__wordColor.doc.crud.undoManager.redo())
  expect(await snapshot(page)).toEqual(after)
  await expect(first).toHaveCSS('color', 'rgb(229, 72, 77)')
  await page.evaluate(id => (window as any).__wordColor.doc.selection.selectBlock(id), id)
  await expect(first).toHaveCSS('color', 'rgb(229, 72, 77)')
  await expect(first).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  await box.screenshot({path: test.info().outputPath('shadow-inline-colors.png')})
  await page.locator('playground-home').evaluate(element => {
    const app = (window as any).ng.getComponent(element)
    app.syncSnapshotViewerFromEditor()
    app.snapshotViewerSnapshot = (window as any).__wordColor.doc.exportSnapshot()
  })
  const viewer = page.locator(`bc-snapshot-viewer [data-block-id="${id}"]`)
  await expect(viewer.locator('c-text').first()).toHaveCSS('color', 'rgb(229, 72, 77)')
  await expect(viewer.locator('c-text').last()).toHaveCSS('color', 'rgb(22, 119, 170)')
  await expect(viewer.locator('c-text').first()).not.toHaveCSS('text-shadow', 'none')
  await page.evaluate(id => (window as any).__wordColor.doc.crud.updateBlockProps(id, {textShadow: null}), id)
  await expect(first).toHaveCSS('text-shadow', 'none')
  await expect(first).toHaveCSS('color', 'rgb(229, 72, 77)')
})

for (const effect of [
  {name: '渐变', props: {textFill: 'linear-gradient(90deg, #123456, #654321)'}},
  {name: '描边', props: {textOutline: '1px #123456'}},
]) test(`${effect.name}叠加阴影保持统一绘制，不写入无法显示的局部颜色`, async ({page}) => {
  const {id} = await setup(page, true)
  await page.evaluate(({id, props}) => (window as any).__wordColor.doc.crud.updateBlockProps(id, {
    ...props, textShadow: '45deg 2px 4px #000000 / 0.25',
  }), {id, props: effect.props})
  const before = await snapshot(page)
  await openAppearance(page)
  await pick(page, '#E5484D')
  expect(await snapshot(page)).toEqual(before)
  await expect(page.getByText('此文字效果使用整框颜色，请选中文本框边框后改色', {exact: true})).toBeVisible()
  const content = page.locator(`#word-color-fixture [data-block-id="${id}"] .text-box-block__content`)
  const glyph = content.locator('c-text').first()
  await expect(glyph).not.toHaveCSS('text-shadow', 'none')
  if (effect.name === '渐变') {
    await expect(content).toHaveCSS('background-image', /linear-gradient/)
    await expect(glyph).toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)')
  } else {
    await expect(glyph).toHaveCSS('color', 'rgb(229, 72, 77)')
    await expect(glyph).toHaveCSS('-webkit-text-stroke-color', 'rgb(18, 52, 86)')
    expect(await glyph.evaluate(element => parseFloat(getComputedStyle(element).webkitTextStrokeWidth))).toBeGreaterThan(0)
  }
  await page.locator('playground-home').evaluate(element => {
    const app = (window as any).ng.getComponent(element)
    app.syncSnapshotViewerFromEditor()
    app.snapshotViewerSnapshot = (window as any).__wordColor.doc.exportSnapshot()
  })
  const viewer = page.locator(`bc-snapshot-viewer [data-block-id="${id}"] .text-box-block__content`)
  for (const property of ['color', '-webkit-text-fill-color', '-webkit-text-stroke-width', '-webkit-text-stroke-color', 'text-shadow']) {
    await expect(viewer.locator('c-text').first()).toHaveCSS(property, await glyph.evaluate((element, property) => getComputedStyle(element).getPropertyValue(property), property))
  }
  await expect(viewer).toHaveCSS('background-image', await content.evaluate(element => getComputedStyle(element).backgroundImage))
  await page.evaluate(id => (window as any).__wordColor.doc.selection.selectBlock(id), id)
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  await content.screenshot({path: test.info().outputPath(`${effect.name}-shadow.png`)})
  // Removing only the shadow must leave the original paint/stroke unchanged.
  const paint = await glyph.evaluate(element => {
    const style = getComputedStyle(element)
    return {color: style.color, fill: style.webkitTextFillColor, stroke: style.webkitTextStroke}
  })
  await page.evaluate(id => (window as any).__wordColor.doc.crud.updateBlockProps(id, {textShadow: null}), id)
  await expect(glyph).toHaveCSS('text-shadow', 'none')
  expect(await glyph.evaluate(element => {
    const style = getComputedStyle(element)
    return {color: style.color, fill: style.webkitTextFillColor, stroke: style.webkitTextStroke}
  })).toEqual(paint)
  if (effect.name === '渐变') await expect(content).toHaveCSS('background-image', /linear-gradient/)
})
