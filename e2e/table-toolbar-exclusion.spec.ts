import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname) ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const id = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const snapshot = doc.schemas.createSnapshot('table', [3, 3, [
      ['Alpha Beta Gamma', '第二格', '第三格'], ['Delta Epsilon Zeta', '第五格', '第六格'], ['Eta Theta Iota', '第八格', '第九格'],
    ]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
    doc.interaction.set('mixed')
    await doc.navigateToBlock(snapshot.id)
    const table = doc.getBlockById(snapshot.id)
    const first = doc.model.getChildrenIds(table.getCellByCoordinate(0, 0).id)[0]
    const second = doc.model.getChildrenIds(table.getCellByCoordinate(1, 0).id)[0]
    doc.crud.undoManager.clearHistory()
    ;(window as any).__tableExclusion = {doc, table, first, second}
    return snapshot.id as string
  })
  return page.locator(`[data-block-id="${id}"]`)
}

const structure = (page: Page) => page.locator('.cdk-overlay-pane table-structure-toolbar')
const textToolbar = (page: Page) => page.locator('.cdk-overlay-pane .float-text-toolbar')
async function textRange(page: Page, second = false) {
  await page.evaluate(second => {
    const state = (window as any).__tableExclusion
    state.doc.root.hostElement.focus()
    state.doc.getBlockById(second ? state.second : state.first).setInlineRange(0, 5)
  }, second)
}

for (const kind of ['cells', 'row', 'col'] as const) {
  test(`${kind}: text formatting and table structure tools switch exclusively without changing targets`, async ({page}) => {
    const table = await setup(page)
    await table.locator('.paragraph-block').first().click()
    await page.getByRole('button', {name:'单元格选区操作'}).click()
    await expect(structure(page)).toBeVisible()
    await textRange(page)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    await page.evaluate(kind => {
      const {doc, table} = (window as any).__tableExclusion
      if (kind === 'row') table.onEdgeRowSelected([0, 0])
      else if (kind === 'col') table.onEdgeColSelected([0, 0])
      else doc.selection.setTableCellSelection(table, table.getCellByCoordinate(0, 0), table.getCellByCoordinate(1, 1))
    }, kind)
    await expect(textToolbar(page)).toHaveCount(0)
    await expect(structure(page)).toBeVisible()
    await textRange(page)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    await textRange(page, true)
    await expect(structure(page)).toHaveCount(0)
    await expect(textToolbar(page)).toBeVisible()
    expect(await page.evaluate(() => {
      const {doc, second} = (window as any).__tableExclusion
      const s = doc.selection.value
      return {block: s.start.blockId === second, start: s.start.offset, end: s.end.offset}
    })).toEqual({block: true, start: 0, end: 5})
  })
}

test('native word selection owns text tools; returning to a caret restores the explicit cell entry', async ({page}) => {
  const table = await setup(page)
  const paragraph = table.locator('.paragraph-block').first()
  await paragraph.dblclick({position: {x: 22, y: 12}})
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.doc.selection.value?.collapsed)).toBe(false)
  await expect(structure(page)).toHaveCount(0)
  await expect(textToolbar(page)).toBeVisible()
  await paragraph.click({position: {x: 22, y: 12}})
  await expect(textToolbar(page)).toHaveCount(0)
  await expect(structure(page)).toHaveCount(0)
  await page.getByRole('button', {name:'单元格选区操作'}).click()
  await expect(structure(page)).toBeVisible()
})

test('range formatting stays undoable and a pending text toolbar cannot reappear over row tools', async ({page}) => {
  const table = await setup(page)
  await table.locator('.paragraph-block').first().click()
  await textRange(page)
  await expect(textToolbar(page)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+b')
  expect(await page.evaluate(() => {
    const {doc, first} = (window as any).__tableExclusion
    return doc.model.getTextDeltas(first).some((d: any) => d.attributes?.['a:bold'])
  })).toBe(true)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await page.evaluate(() => {
    const {doc, first} = (window as any).__tableExclusion
    return doc.model.getTextDeltas(first).some((d: any) => d.attributes?.['a:bold'])
  })).toBe(false)
  await textRange(page)
  await page.evaluate(() => {
    const {table} = (window as any).__tableExclusion
    table.onEdgeRowSelected([0, 0])
  })
  await expect(structure(page)).toBeVisible()
  await expect(textToolbar(page)).toHaveCount(0)
  // Past the configured debounce: stale text opens must not overlap the row menu.
  await page.waitForTimeout(450)
  await expect(textToolbar(page)).toHaveCount(0)
  await structure(page).locator('button').filter({has: page.locator('i.bc_xiajiantou-jia')}).click()
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.table.rowLength)).toBe(4)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.table.rowLength)).toBe(3)
})

test('打开行菜单后移到 block-controller，菜单保持同一实例且不重播入场动画', async ({page}) => {
  const table=await setup(page)
  const paragraph=table.locator('.paragraph-block').first()
  await page.evaluate(()=>{const {table,doc}=(window as any).__tableExclusion;const p=table.getCellByCoordinate(0,1).firstChildren;doc.crud.transact(()=>p.insertText(p.textLength,'\n较高行里的说明内容'.repeat(26)))})
  await paragraph.hover()
  await page.waitForFunction(() => {
    const host=document.querySelector('bc-drag-handle')
    return !!host && !!(window as any).ng.getComponent(host).activeBlock
  })
  await page.getByRole('button',{name:'行操作，拖动可移动行'}).click()
  await expect(structure(page)).toBeVisible()
  await page.waitForTimeout(200)
  await structure(page).evaluate(el => {
    ;(window as any).__tableMenuNode=el
    ;(window as any).__tableMenuAnimations=0
    el.addEventListener('animationstart',()=> (window as any).__tableMenuAnimations++)
  })
  const handle=page.locator('bc-drag-handle:not([data-bc-owned-block-handle]) .btn')
  const a=(await structure(page).boundingBox())!, b=(await handle.boundingBox())!
  console.log('MENU_CONTROLLER_GEOMETRY',{menu:a,controller:b,overlap:a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y})
  expect(a.x>=b.x+b.width || a.x+a.width<=b.x || a.y>=b.y+b.height || a.y+a.height<=b.y).toBe(true)
  await handle.hover()
  await page.waitForTimeout(650)
  await expect(structure(page)).toBeVisible()
  expect(await structure(page).evaluate(el => el===(window as any).__tableMenuNode)).toBe(true)
  expect(await page.evaluate(()=> (window as any).__tableMenuAnimations)).toBe(0)
})


test('通用块抓手跳过表格本体，单元格内段落仍保留原抓手', async ({page}) => {
  const table = await setup(page)
  await page.evaluate(() => {
    const {doc, table} = (window as any).__tableExclusion
    const plugin = doc.plugins.find((p:any) => p.name === 'block-controller')
    plugin.clearActiveBlock()
    table.hostElement.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))
  })
  await page.waitForTimeout(50)
  expect(await page.evaluate(() => (window as any).__tableExclusion.doc.plugins.find((p:any)=>p.name==='block-controller')._activeBlock?.flavour ?? null)).toBeNull()
  await table.locator('.paragraph-block').first().hover()
  await expect.poll(() => page.evaluate(() => (window as any).__tableExclusion.doc.plugins.find((p:any)=>p.name==='block-controller')._activeBlock?.flavour)).toBe('paragraph')
  await expect(page.getByRole('button',{name:'表格操作',exact:true})).toBeVisible()
  await page.locator('bc-drag-handle:not([data-bc-owned-block-handle]) .drag-handle').hover()
  await expect(page.locator('.cdk-overlay-pane').getByText('复制',{exact:true}).last()).toBeVisible()
  await expect(page.locator('.cdk-overlay-pane').getByText('修复表格',{exact:true})).toHaveCount(0)
  await expect(page.locator('.cdk-overlay-pane').getByText('列宽调整',{exact:true})).toHaveCount(0)
  const menuBounds=(await page.locator('.cdk-overlay-pane .bc-block-menu-surface').first().boundingBox())!
  const handleBounds=(await page.locator('bc-drag-handle:not([data-bc-owned-block-handle]) .btn').boundingBox())!
  const boundary=await page.evaluate(()=>{
    const r=(window as any).__tableExclusion.doc.scrollContainer.getBoundingClientRect()
    return {left:Math.max(0,r.left)+8,right:Math.min(innerWidth,r.right)-8}
  })
  expect(menuBounds.x).toBeGreaterThanOrEqual(boundary.left)
  expect(menuBounds.x+menuBounds.width).toBeLessThanOrEqual(boundary.right)
  if(handleBounds.x-menuBounds.width-6>=boundary.left) expect(menuBounds.x+menuBounds.width).toBeLessThanOrEqual(handleBounds.x)
  const copy = page.locator('.cdk-overlay-pane bc-float-toolbar-item').filter({hasText:/^复制$/}).last()
  await expect(copy).toHaveCSS('height','30px')
  await expect(copy.locator('span')).toHaveCSS('font-size','14px')
  await expect(copy).toHaveCSS('column-gap','8px')
  await page.screenshot({path:test.info().outputPath('block-controller-paragraph.png')})
})

test('普通块菜单在受限 scrollContainer 内避让自己的抓手',async({page})=>{
  const table=await setup(page)
  await page.evaluate(()=>{
    const el=(window as any).__tableExclusion.doc.scrollContainer
    el.style.height='330px';el.style.maxHeight='330px';el.style.overflow='auto'
  })
  await table.locator('.paragraph-block').first().hover()
  const handle=page.locator('bc-drag-handle:not([data-bc-owned-block-handle]) .drag-handle')
  await handle.hover()
  const menu=page.locator('.cdk-overlay-pane .bc-block-menu-surface').first()
  await expect(menu).toBeVisible()
  await expect(menu.locator('.bc-float-toolbar__wrapper').first()).not.toHaveCSS('box-shadow','none')
  await expect(menu.locator('xpath=ancestor::*[contains(@class,"cdk-overlay-pane")]')).toHaveCSS('overflow-y','visible')
  await expect.poll(async()=>{
    const m=(await menu.boundingBox())!,h=(await handle.boundingBox())!
    return m.x+m.width<=h.x+1 || m.x>=h.x+h.width-1 || m.y+m.height<=h.y+1 || m.y>=h.y+h.height-1
  }).toBe(true)
  const h=(await handle.boundingBox())!
  expect(await page.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest('bc-drag-handle'),{x:h.x+h.width/2,y:h.y+h.height/2})).toBe(true)
  const add=menu.locator('.append-more-btn')
  await add.scrollIntoViewIfNeeded();await add.hover()
  const child=page.locator('.cdk-overlay-pane .bc-block-menu-surface').filter({hasText:'高亮块'}).last()
  await expect(child).toBeVisible()
  const anchor=(await add.boundingBox())!,sub=(await child.boundingBox())!
  expect(sub.y).toBeLessThan(anchor.y+anchor.height)
  expect(sub.y+sub.height).toBeGreaterThan(anchor.y)
  await expect(child.locator('xpath=ancestor::*[contains(@class,"cdk-overlay-pane")]')).toHaveCSS('overflow-y','visible')
  await page.mouse.move(sub.x+Math.min(20,sub.width/2),Math.max(sub.y+8,Math.min(anchor.y+anchor.height/2,sub.y+sub.height-8)))
  await expect(child).toBeVisible()
  await page.screenshot({path:test.info().outputPath('paragraph-menu-preserves-handle.png')})
})

for (const height of [600, 800, 1000]) {
  test(`长二级菜单在 ${height}px 视口内保持触发行连接`, async ({page}) => {
    await page.setViewportSize({width:1200,height})
    const table=await setup(page)
    await table.locator('.paragraph-block').first().hover()
    const handle=page.locator('bc-drag-handle:not([data-bc-owned-block-handle]) .drag-handle')
    await handle.hover()
    const menu=page.locator('.cdk-overlay-pane .bc-block-menu-surface').first()
    await expect(menu).toBeVisible()
    const add=menu.locator('.append-more-btn')
    await add.scrollIntoViewIfNeeded();await add.hover()
    const child=page.locator('.cdk-overlay-pane .bc-block-menu-surface').filter({hasText:'高亮块'}).last()
    await expect(child).toBeVisible()
    await page.waitForTimeout(250)
    const anchor=(await add.boundingBox())!,sub=(await child.boundingBox())!
    expect(sub.y).toBeLessThan(anchor.y+anchor.height)
    expect(sub.y+sub.height).toBeGreaterThan(anchor.y)
    const boundary=await page.evaluate(()=>{
      const doc=(window as any).__tableExclusion.doc
      const r=doc.scrollContainer.getBoundingClientRect()
      return {top:Math.max(0,r.top)+8,bottom:Math.min(document.documentElement.clientHeight,r.bottom)-8}
    })
    expect(sub.y).toBeGreaterThanOrEqual(boundary.top-1)
    expect(sub.y+sub.height).toBeLessThanOrEqual(boundary.bottom+1)
    const menuBounds=(await menu.boundingBox())!
    expect(Math.min(Math.abs(sub.x-menuBounds.x-menuBounds.width),Math.abs(menuBounds.x-sub.x-sub.width))).toBeLessThanOrEqual(8)
    await page.mouse.move(sub.x+8,Math.max(sub.y+8,Math.min(anchor.y+anchor.height/2,sub.y+sub.height-8)),{steps:8})
    await expect(child).toBeVisible()
    await page.screenshot({path:test.info().outputPath('connected-submenu.png')})
  })
}
