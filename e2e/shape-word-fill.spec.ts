import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page, range = false, caret = false) {
  await page.setViewportSize({width: 1440, height: 1000})
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async ({range, caret}) => {
    await document.fonts.ready
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const Format = source.plugins.find((p: any) => p.name === 'object-format-toolbar').constructor
    const Float = source.plugins.find((p: any) => p.name === 'float-text-toolbar').constructor
    const plugin = new Format()
    const viewport = document.createElement('div')
    viewport.id = 'shape-word-fixture'
    viewport.style.cssText = 'position:fixed;left:40px;top:50px;width:1100px;height:800px;overflow:auto;background:white;z-index:20;padding:90px'
    const mount = document.createElement('div'); viewport.append(mount); document.body.append(viewport)
    const doc = new source.constructor({...source.config, currentUserId: 'shape-fill-test', yDoc: new source.yDoc.constructor(),
      plugins: [plugin, new Float()], readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
    const shape = doc.schemas.createSnapshot('shape', ['rectangle', [
      {insert: '形状', attributes: {'s:color': '#FFFFFF', 'a:bold': true, 't:px': 28}},
      {insert: '文字', attributes: {'s:color': '#1677AA', 'a:italic': true}},
    ]])
    Object.assign(shape.props, {width: 360, height: 140, textFill: '#123456'})
    const childId = shape.children[0].id
    const other = doc.schemas.createSnapshot('shape', ['rectangle', '其他'])
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [shape, other]}, mount)
    if (range) doc.interaction.setExperience('design')
    doc.root.hostElement.focus({preventScroll: true})
    for (let i = 0; i < 3; i++) await new Promise<void>(r => requestAnimationFrame(() => r()))
    if (range) doc.selection.setSelection({blockId: childId, type: 'text', offset: 0}, {blockId: childId, type: 'text', offset: caret ? 0 : 2})
    else doc.selection.selectBlock(shape.id)
    source.destroy(); doc.crud.undoManager.stopCapturing()
    ;(window as any).__shapeWord = {doc, plugin, id: shape.id, childId, other: other.id}
    return {id: shape.id as string, childId: childId as string}
  }, {range, caret})
}
const toolbar = (page: Page) => page.locator('bc-object-format-toolbar')
const panel = (page: Page) => toolbar(page).locator('[data-object-format-section="text-effects"]')
async function open(page: Page) {
  const text = toolbar(page).getByRole('button', {name: '文本选项', exact: true})
  if (await text.getAttribute('aria-expanded') !== 'true') await text.click()
  await toolbar(page).getByText('外观', {exact: true}).click()
}
async function color(page: Page) {
  await panel(page).locator('bc-shape-fill-panel cs-color-picker').first().getByRole('button').click()
  await page.getByRole('radio', {name: '#E5484D', exact: true}).first().click()
}
async function fillType(page: Page, label: string) {
  await panel(page).locator('bc-shape-fill-panel cs-select').click()
  await page.getByRole('option', {name: label, exact: true}).click()
}
const snapshot = (page: Page) => page.evaluate(() => {
  const {doc, id} = (window as any).__shapeWord
  return doc.model.toSnapshot(id)
})
const runs = (page: Page, id: string) => page.locator(`#shape-word-fixture [data-block-id="${id}"] c-text`)
async function snapshotMatches(page: Page, id: string) {
  await page.locator('playground-home').evaluate(app => {
    const c = (window as any).ng.getComponent(app), {doc} = (window as any).__shapeWord
    c.snapshotViewerSnapshot = doc.model.toSnapshot(doc.rootId)
    c.activeMainTab = 'viewer'; c.activeViewerMode = 'snapshot'; c.cdr.detectChanges()
  })
  const read = (elements: Element[]) => elements.map(e => {
    const css = getComputedStyle(e)
    return [css.color, css.getPropertyValue('-webkit-text-fill-color'), css.backgroundImage]
  })
  await expect.poll(() => page.locator(`bc-snapshot-viewer [data-block-id="${id}"] c-text`).evaluateAll(read)).toEqual(await runs(page, id).evaluateAll(read))
}

test('形状整块文字填充统一行内颜色，保留字符格式，单步撤销重做', async ({page}) => {
  const {id} = await setup(page)
  const before = await snapshot(page)
  await open(page)
  await expect(panel(page)).toContainText('文字填充（混合）')
  await color(page)
  const after = await snapshot(page)
  expect(after.props.textFill).toBe('#E5484D')
  expect(after.children[0].children).toEqual(before.children[0].children.map((d: any) => {
    const {'s:color': _, ...attributes} = d.attributes
    return {...d, attributes}
  }))
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await expect(runs(page, id).last()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await expect(runs(page, id).first()).toHaveCSS('font-weight', '700')
  await expect(runs(page, id).first()).toHaveCSS('font-size', '28px')
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.redo())
  expect(await snapshot(page)).toEqual(after)
  await snapshotMatches(page, id)
})

test('形状划词文字填充只修改选中文字，回显选区填充并保留默认值', async ({page}) => {
  const {id} = await setup(page, true)
  const before = await snapshot(page)
  await open(page); await color(page)
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[1]).toEqual(before.children[0].children[1])
  const attrs = after.children[0].children[0].attributes
  expect(JSON.parse(attrs['t:fill'])).toEqual({type: 'solid', color: '#E5484D', opacity: 1})
  expect(attrs['s:color']).toBeUndefined()
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await expect(runs(page, id).last()).toHaveCSS('-webkit-text-fill-color', 'rgb(22, 119, 170)')
  await expect(panel(page).locator('bc-shape-fill-panel cs-color-picker').first()).toContainText(/e5484d/i)
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  expect(await page.evaluate(() => {
    const s = (window as any).__shapeWord.doc.selection.value
    return [s.start.offset, s.end.offset]
  })).toEqual([0, 2])
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.redo())
  await snapshotMatches(page, id)
})

for (const kind of ['渐变填充', '无填充']) test(`形状划词${kind}只作用于选区，持久模型与快照一致`, async ({page}) => {
  const {id} = await setup(page, true)
  const before = await snapshot(page)
  await open(page); await fillType(page, kind)
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[1]).toEqual(before.children[0].children[1])
  const paint = JSON.parse(after.children[0].children[0].attributes['t:fill'])
  expect(paint.type).toBe(kind === '渐变填充' ? 'linear-gradient' : 'none')
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)')
  await expect(runs(page, id).last()).toHaveCSS('-webkit-text-fill-color', 'rgb(22, 119, 170)')
  if (kind === '渐变填充') await expect(runs(page, id).first()).toHaveCSS('background-image', /linear-gradient/)
  else await expect(runs(page, id).first()).toHaveCSS('background-image', 'none')
  await snapshotMatches(page, id)
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
})

test('光标文字填充只设置后续输入颜色，真实输入继承填充', async ({page}) => {
  const {id} = await setup(page, true, true)
  const before = await snapshot(page)
  await open(page); await color(page)
  expect(await snapshot(page)).toEqual(before)
  await page.keyboard.type('X')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[0].insert).toBe('X')
  expect(JSON.parse(after.children[0].children[0].attributes['t:fill']).color).toBe('#E5484D')
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
})

test('整块渐变后局部无填充能隐藏字形；再次整块纯色统一覆盖', async ({page}) => {
  const {id, childId} = await setup(page)
  await open(page); await fillType(page, '渐变填充')
  await expect(runs(page, id).first()).toHaveCSS('background-image', /linear-gradient/)
  await page.evaluate(({childId}) => {
    const {doc} = (window as any).__shapeWord
    doc.interaction.setExperience('design'); doc.root.hostElement.focus({preventScroll:true})
    doc.selection.setSelection({blockId: childId, type:'text', offset:0}, {blockId: childId, type:'text', offset:2})
  }, {childId})
  await open(page); await fillType(page, '无填充')
  await expect(runs(page, id).first()).toHaveCSS('background-image', 'none')
  await expect(runs(page, id).last()).toHaveCSS('background-image', /linear-gradient/)
  await snapshotMatches(page, id)
  await page.evaluate(id => {
    const {doc} = (window as any).__shapeWord
    doc.root.hostElement.focus({preventScroll:true}); doc.selection.selectBlock(id)
  }, id)
  await open(page); await fillType(page, '纯色填充'); await color(page)
  const after = await snapshot(page)
  expect(after.children[0].children.every((d: any) => !d.attributes?.['t:fill'] && !d.attributes?.['s:color'])).toBe(true)
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
  await expect(runs(page, id).last()).toHaveCSS('-webkit-text-fill-color', 'rgb(229, 72, 77)')
})

test('划词填充不透明度只修改当前选区，锁定文字和过期对象命令不写入', async ({page}) => {
  const {id, childId} = await setup(page, true)
  const before = await snapshot(page)
  await open(page)
  const slider = panel(page).getByRole('slider', {name: '文字填充不透明度', exact: true})
  await slider.focus(); await slider.press('Home'); await slider.press('ArrowRight')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[1]).toEqual(before.children[0].children[1])
  expect(JSON.parse(after.children[0].children[0].attributes['t:fill']).opacity).toBe(0.01)
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color', 'rgba(255, 255, 255, 0.01)')
  await page.evaluate(({id, childId}) => {
    const {doc} = (window as any).__shapeWord
    doc.setBlockReadonly(childId, true)
    doc.root.hostElement.focus({preventScroll:true}); doc.selection.selectBlock(id)
  }, {id, childId})
  const locked = await snapshot(page)
  await open(page); await color(page)
  expect(await snapshot(page)).toEqual(locked)
  await page.evaluate(() => {
    const {doc, plugin, id, other} = (window as any).__shapeWord
    doc.selection.selectBlock(other); plugin.activeIds = [id]
    plugin.applyPatch({}, undefined, {type:'solid', color:'#123456', opacity:1})
  })
  expect(await snapshot(page)).toEqual(locked)
})

test('局部渐变后再用划词浮动工具栏字体颜色，替换所选填充并保留高亮', async ({page}) => {
  const {id, childId} = await setup(page, true)
  await open(page); await fillType(page, '渐变填充')
  await page.evaluate(({childId}) => {
    const {doc} = (window as any).__shapeWord
    doc.crud.formatText(childId, 0, 2, {'s:background':'#ffff00'})
    doc.root.hostElement.focus({preventScroll:true})
    doc.selection.setSelection({blockId:childId,type:'text',offset:0},{blockId:childId,type:'text',offset:2})
  }, {childId})
  await expect(runs(page, id).first()).toHaveCSS('background-image', /linear-gradient/)
  const wrapper = runs(page, id).first().locator('..')
  await expect(wrapper).toHaveCSS('background-color','rgb(255, 255, 0)')
  await expect(wrapper).toHaveCSS('background-clip','border-box')
  const colorButton = page.locator('.float-text-toolbar bc-float-toolbar-item').filter({has:page.locator('.bc_bianji')})
  await colorButton.click()
  await page.locator('bc-color-picker .bc-color-group').filter({hasText:'字体颜色'}).locator('.bc-color-group-list__item').last().click()
  const after = await snapshot(page)
  expect(after.children[0].children[0].attributes['t:fill']).toBeUndefined()
  expect(after.children[0].children[0].attributes['s:color']).toBe('#E03E3E')
  expect(after.children[0].children[0].attributes['s:background']).toBe('#ffff00')
  await expect(runs(page, id).first()).toHaveCSS('-webkit-text-fill-color','rgb(224, 62, 62)')
  await snapshotMatches(page,id)
  await page.evaluate(id => {
    const {doc} = (window as any).__shapeWord
    doc.root.hostElement.focus({preventScroll:true}); doc.selection.selectBlock(id)
  },id)
  await page.screenshot({path:test.info().outputPath('shape-fill-with-highlight.png')})
})

for (const range of [false, true]) test(`混合文字只调不透明度保留每段颜色（${range ? '划词' : '整块'}）`, async ({page}) => {
  const {id, childId} = await setup(page, range)
  if (range) await page.evaluate(childId => {
    const {doc} = (window as any).__shapeWord
    doc.selection.setSelection({blockId:childId,type:'text',offset:0},{blockId:childId,type:'text',offset:4})
  }, childId)
  const before = await snapshot(page)
  await open(page)
  const slider = panel(page).getByRole('slider', {name: '文字填充不透明度', exact: true})
  await slider.focus(); await slider.press('ArrowLeft')
  const after = await snapshot(page)
  expect(after.children[0].children.map((d:any) => JSON.parse(d.attributes['t:fill']))).toEqual([
    {type:'solid',color:'#FFFFFF',opacity:0.99}, {type:'solid',color:'#1677AA',opacity:0.99},
  ])
  if (range) expect(after.props).toEqual(before.props)
  await expect(slider).toHaveAttribute('aria-valuenow','99')
  await expect(runs(page,id).first()).toHaveCSS('-webkit-text-fill-color','rgba(255, 255, 255, 0.99)')
  await expect(runs(page,id).last()).toHaveCSS('-webkit-text-fill-color','rgba(22, 119, 170, 0.99)')
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.undo())
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => (window as any).__shapeWord.doc.crud.undoManager.redo())
  await snapshotMatches(page,id)
})

test('光标选择渐变填充后真实输入继承渐变，已有文字保持原样', async ({page}) => {
  const {id} = await setup(page,true,true)
  const before = await snapshot(page)
  await open(page); await fillType(page,'渐变填充')
  expect(await snapshot(page)).toEqual(before)
  await page.keyboard.type('X')
  const after = await snapshot(page)
  expect(after.props).toEqual(before.props)
  expect(after.children[0].children[0].insert).toBe('X')
  expect(JSON.parse(after.children[0].children[0].attributes['t:fill']).type).toBe('linear-gradient')
  await expect(runs(page,id).first()).toHaveCSS('background-image',/linear-gradient/)
})

test('选区纯色填充同步到划词浮动工具栏颜色', async ({page}) => {
  const {id, childId} = await setup(page,true)
  await open(page); await color(page)
  await page.evaluate(childId => {
    const {doc} = (window as any).__shapeWord
    doc.root.hostElement.focus({preventScroll:true})
    doc.selection.setSelection({blockId:childId,type:'text',offset:0},{blockId:childId,type:'text',offset:2})
  },childId)
  const button = page.locator('.float-text-toolbar bc-float-toolbar-item').filter({has:page.locator('.bc_bianji')})
  await expect(button).toHaveCSS('color','rgb(229, 72, 77)')
  await expect(runs(page,id).first()).toHaveCSS('-webkit-text-fill-color','rgb(229, 72, 77)')
})
