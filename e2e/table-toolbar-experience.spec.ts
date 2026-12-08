import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort()
      : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const snapshot = doc.schemas.createSnapshot('table', [3, 3, [['甲', '乙', '丙'], ['丁', '戊', '己'], ['庚', '辛', '壬']]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
    await doc.navigateToBlock(snapshot.id)
    doc.crud.undoManager.clearHistory()
    ;(window as any).tableExperience = {doc, table: doc.getBlockById(snapshot.id)}
    return snapshot.id
  })
}

test('轻量档正文输入不弹表格菜单，选行可操作且支持撤销，专注关闭菜单', async ({page}) => {
  const id = await setup(page)
  const table = page.locator(`[data-block-id="${id}"]`)
  const text = table.locator('.edit-container').first()
  const toolbar = page.locator('.cdk-overlay-pane table-structure-toolbar')
  const profile = page.getByTestId('editing-experience')
  await profile.getByRole('button', {name: '轻量编辑', exact: true}).click()
  await text.click()
  await page.keyboard.type('LIGHT')
  await expect(text).toContainText('LIGHT')
  await expect(toolbar).toHaveCount(0)
  await expect(page.locator('bc-fixed-toolbar')).toBeVisible()
  await text.hover()
  await page.getByRole('button', {name:'行操作，拖动可移动行'}).click()
  await expect(toolbar).toBeVisible()
  await toolbar.locator('button').filter({has: page.locator('i.bc_xiajiantou-jia')}).click()
  await expect.poll(() => page.evaluate(() => (window as any).tableExperience.table.rowLength)).toBe(4)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => (window as any).tableExperience.table.rowLength)).toBe(3)
  await text.click()
  await expect(toolbar).toHaveCount(0)
  await profile.getByRole('button', {name: '图文混排', exact: true}).click()
  await text.click()
  await page.getByRole('button', {name:'单元格选区操作'}).click()
  await expect(toolbar).toBeVisible()
  await profile.getByRole('button', {name: '专注内容', exact: true}).click()
  await expect(toolbar).toHaveCount(0)
  await text.click()
  await page.keyboard.type('FOCUS')
  await expect(text).toContainText('FOCUS')
  await expect(toolbar).toHaveCount(0)
})

test('全屏与普通态共用策略，切换开关保持表格选区和内容', async ({page}) => {
  const id = await setup(page)
  const table = page.locator(`[data-block-id="${id}"]`)
  await table.locator('.edit-container').first().click()
  await page.getByRole('button', {name:'单元格选区操作'}).click()
  await expect(page.locator('.cdk-overlay-pane table-structure-toolbar')).toBeVisible()
  await page.evaluate(() => (window as any).tableExperience.table.toggleFullscreen())
  const inlineMenu = table.locator('.bc-table-fullscreen-menu table-structure-toolbar')
  await page.getByRole('button', {name:'单元格选区操作'}).click()
  await expect(inlineMenu).toBeVisible()
  await page.evaluate(() => {
    const {doc} = (window as any).tableExperience
    doc.interaction.configure({preset: 'mixed', overrides: {plugins: {tableToolbar: {textFocus: false}}}})
  })
  await expect(inlineMenu).toHaveCount(0)
  await page.evaluate(() => {
    const p = (window as any).tableExperience
    p.doc.selection.setTableCellSelection(p.table, p.table.getCellByCoordinate(0, 0), p.table.getCellByCoordinate(1, 1))
    p.before = JSON.stringify(p.doc.exportSnapshot())
    p.selection = p.doc.selection.value.toJSON()
  })
  await expect(inlineMenu).toBeVisible()
  await page.evaluate(() => (window as any).tableExperience.doc.interaction.setOverrides({plugins: {tableToolbar: {enabled: false}}}))
  await expect(inlineMenu).toHaveCount(0)
  expect(await page.evaluate(() => {
    const p = (window as any).tableExperience
    return {content: p.before === JSON.stringify(p.doc.exportSnapshot()), selection: JSON.stringify(p.selection) === JSON.stringify(p.doc.selection.value.toJSON())}
  })).toEqual({content: true, selection: true})
  await page.evaluate(() => (window as any).tableExperience.doc.interaction.set('design'))
  await expect(inlineMenu).toBeVisible()
  await page.evaluate(() => (window as any).tableExperience.doc.toggleReadonly(true))
  await expect(inlineMenu).toHaveCount(0)
  await page.evaluate(() => (window as any).tableExperience.table.toggleFullscreen())
  await expect(page.locator('.cdk-overlay-pane table-structure-toolbar')).toHaveCount(0)
})

test('专注模式保留表格基础操作，正文输入安静，关闭表格开关和只读仍隐藏', async ({page}) => {
  const id=await setup(page)
  const table=page.locator(`[data-block-id="${id}"]`)
  const text=table.locator('.edit-container').first()
  const toolbar=page.locator('.cdk-overlay-pane table-structure-toolbar')
  await page.getByTestId('editing-experience').getByRole('button',{name:'专注内容',exact:true}).click()
  await text.click()
  await page.keyboard.type('FOCUS')
  await expect(text).toContainText('FOCUS')
  await expect(toolbar).toHaveCount(0)
  await expect(page.getByRole('button',{name:'单元格选区操作'})).toHaveCount(0)
  const actions=page.getByRole('group',{name:'表格快捷操作'})
  const auto=actions.getByRole('button',{name:'自动列宽',exact:true})
  await expect(actions).toBeVisible()
  // 正文块操作是独立的默认开启偏好，不随“专注内容”档位关闭。
  await text.hover()
  await expect(page.getByRole('button',{name:'表格操作',exact:true})).toBeVisible()
  const initial=await page.evaluate(()=>(window as any).tableExperience.table.isAutoColumnWidth)
  await auto.click()
  await expect(auto).toHaveAttribute('aria-pressed',String(!initial))
  await page.evaluate(()=>(window as any).tableExperience.doc.crud.undoManager.undo())
  await expect(auto).toHaveAttribute('aria-pressed',String(initial))
  await text.hover()
  await expect(page.getByRole('button',{name:'列操作，拖动可移动列'})).toBeVisible()
  await page.getByRole('button',{name:'行操作，拖动可移动行'}).click()
  await expect(toolbar).toBeVisible()
  await toolbar.locator('button').filter({has:page.locator('i.bc_xiajiantou-jia')}).click()
  await expect.poll(()=>page.evaluate(()=>(window as any).tableExperience.table.rowLength)).toBe(4)
  await page.evaluate(()=>(window as any).tableExperience.doc.crud.undoManager.undo())
  await expect.poll(()=>page.evaluate(()=>(window as any).tableExperience.table.rowLength)).toBe(3)
  await page.keyboard.press('Escape')
  await actions.getByRole('button',{name:'全屏表格',exact:true}).click()
  await expect(table).toHaveClass(/bc-table-fullscreen/)
  await expect(actions).toHaveCount(0)
  await page.getByRole('button',{name:'退出全屏',exact:true}).last().click()
  await expect(table).not.toHaveClass(/bc-table-fullscreen/)
  await text.hover()
  await page.screenshot({path:test.info().outputPath('focus-table-controls.png')})
  await page.evaluate(()=>(window as any).tableExperience.doc.interaction.setOverrides({plugins:{tableToolbar:{enabled:false}}}))
  await expect(actions).toHaveCount(0)
  await expect(page.getByRole('button',{name:'行操作，拖动可移动行'})).toHaveCount(0)
  await page.evaluate(()=>(window as any).tableExperience.doc.interaction.setOverrides({}))
  await expect(actions).toBeVisible()
  await page.evaluate(()=>(window as any).tableExperience.doc.toggleReadonly(true))
  await expect(page.locator('bc-table-edge-controls')).toHaveCount(0)
})

test('切换专注或隐藏 controller 时，全屏和自动列宽保持原位置', async ({page}) => {
  const id=await setup(page)
  const table=page.locator(`[data-block-id="${id}"]`)
  await page.getByTestId('editing-experience').getByRole('button',{name:'图文混排',exact:true}).click()
  await table.locator('.edit-container').first().click()
  const actions=page.getByRole('group',{name:'表格快捷操作'})
  await expect(actions).toBeVisible()
  await page.evaluate(()=>document.fonts.ready)
  const position=async()=>{
    const origin=(await table.boundingBox())!
    const full=(await actions.getByRole('button',{name:'全屏表格',exact:true}).boundingBox())!
    const auto=(await actions.getByRole('button',{name:'自动列宽',exact:true}).boundingBox())!
    return {fullX:full.x-origin.x,fullY:full.y-origin.y,autoX:auto.x-origin.x,autoY:auto.y-origin.y}
  }
  const before=await position()
  const displacement=async()=>{
    const current=await position()
    return Math.max(...Object.keys(before).map(key=>Math.abs(current[key as keyof typeof before]-before[key as keyof typeof before])))
  }
  for (const mode of ['focus','mixed'] as const) {
    await page.evaluate(mode=>(window as any).tableExperience.doc.interaction.setExperience(mode),mode)
    await expect(actions).toBeVisible()
    await expect.poll(displacement).toBeLessThan(.5)
  }
  await page.evaluate(()=>(window as any).tableExperience.doc.interaction.setOverrides({plugins:{blockController:{enabled:false}}}))
  await expect(actions).toBeVisible()
  await expect.poll(displacement).toBeLessThan(.5)
  await page.screenshot({path:test.info().outputPath('fixed-table-actions.png')})
})
