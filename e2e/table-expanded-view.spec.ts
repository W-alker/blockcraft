import {expect, test} from '@playwright/test'
import {setupTableEdge, hoverCell, edgeUI} from './helpers/table-edge'

// 验证公共展开合同；宿主对内容边界与顶层投影的具体实现仍由宿主测试覆盖。
async function installExpansionHost(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    ;(window as any).__createTableExpansionHost = (source: any, bounds: HTMLElement) => ({
      expandLabel: '展开', collapseLabel: '收起',
      createController(host: HTMLElement, doc: any) {
        const state$ = new source.viewScale.scale$.constructor(false)
        let original = '', placeholder: HTMLElement | undefined
        const key = (event: KeyboardEvent) => {
          if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) set(false)
        }
        const set = (value: boolean) => {
          if (value === state$.value) return
          if (value) {
            original = host.style.cssText
            placeholder = document.createElement('div')
            placeholder.style.height = `${host.offsetHeight}px`
            host.before(placeholder)
            const r = bounds.getBoundingClientRect()
            host.style.cssText += `;position:fixed;inset:${r.top}px auto auto ${r.left}px;width:${r.width}px;height:${r.height}px;zoom:${1/doc.viewScale.value};margin:0;padding:0`
            host.setAttribute('popover', 'manual'); host.showPopover()
            document.addEventListener('keydown', key)
          } else {
            host.hidePopover(); host.removeAttribute('popover'); host.style.cssText = original
            placeholder?.remove(); document.removeEventListener('keydown', key)
          }
          host.classList.toggle('is-fullscreen', value)
          state$.next(value)
        }
        const controller = {state$, get isExpanded() { return state$.value }, set,
          toggle: () => set(!state$.value), destroy: () => {set(false); state$.complete()}}
        ;(window as any).__hostedExpansion = controller
        return controller
      },
    })
  })
}

for (const hostExpansion of [false, true]) {
  test(`${hostExpansion ? '宿主展开' : '全屏回退'}：上下工具栏、实际边界、缩放、滚动与退出恢复`, async ({page}) => {
    if (hostExpansion) await installExpansionHost(page)
    const table = await setupTableEdge(page, {hostExpansion, scale: 1.25, rows: 30, cols: 8})
    const before = await page.evaluate(() => {
      const {doc, viewport} = (window as any).__tableEdge
      return {snapshot: JSON.stringify(doc.exportSnapshot()), scroll: viewport.scrollTop}
    })
    await hoverCell(page, 0, 0)
    await edgeUI(page).getByRole('button', {name: hostExpansion ? '展开表格' : '全屏表格', exact: true}).click()
    await expect(table).toHaveClass(/is-fullscreen/)
    const header = table.getByRole('toolbar', {name: '表格缩放'})
    await expect(header).toBeVisible()
    const full = (await table.boundingBox())!, head = (await header.boundingBox())!
    const bounds = hostExpansion ? (await page.locator('#table-edge-viewport').boundingBox())! : {x:0, y:0, ...page.viewportSize()!}
    for (const key of ['x','y','width','height'] as const) expect(full[key]).toBeCloseTo(bounds[key], 0)
    expect(head.y).toBeGreaterThan(full.y + full.height / 2)
    await expect(edgeUI(page).getByRole('button', {name:'表格末尾添加一行'})).toHaveCount(0)
    await expect(edgeUI(page).getByRole('button', {name:'表格末尾添加一列'})).toHaveCount(0)
    await table.locator('.edit-container').first().click()
    const top = table.locator('.bc-table-fullscreen-menu')
    await expect(top).toBeVisible()
    await expect(page.locator('.cdk-overlay-pane table-structure-toolbar')).toHaveCount(0)
    expect((await top.boundingBox())!.y).toBeCloseTo(full.y + 12, 0)
    for (const name of ['上方插入行','下方插入行','左侧插入列','右侧插入列','删除行','删除列','自动列宽','列宽调整']) {
      await expect(top.getByRole('button', {name, exact:true})).toBeVisible()
    }
    await header.getByRole('button', {name: '放大', exact: true}).click()
    await expect(header.getByRole('button', {name:'重置缩放'})).toHaveText('110%')
    await header.getByRole('button', {name:'重置缩放'}).click()
    await header.getByRole('button', {name:'适合宽度'}).click()
    const fit = await page.evaluate(() => {
      const {table} = (window as any).__tableEdge
      const el = table.tableScrollable.nativeElement, style = getComputedStyle(el)
      return {zoom: table.fullscreenZoom, expected: (el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))/1080}
    })
    expect(fit.zoom).toBeCloseTo(Math.max(.5, Math.min(3, fit.expected)), 2)
    await header.getByRole('button', {name:'重置缩放'}).click()
    const scroller = table.locator('.table-scrollable')
    await scroller.evaluate(el => {el.scrollTop = 300; el.scrollLeft = 100})
    expect(await scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(200)
    expect((await header.boundingBox())!.y).toBe(head.y)
    await header.getByRole('button', {name: hostExpansion ? '收起' : '退出全屏', exact:true}).click()
    await expect(table).not.toHaveClass(/is-fullscreen/)
    expect(await page.evaluate(() => {
      const {doc, table} = (window as any).__tableEdge
      return {snapshot: JSON.stringify(doc.exportSnapshot()), zoom: table.fullscreenZoom}
    })).toEqual({snapshot:before.snapshot, zoom:1})
    await expect(table).not.toHaveAttribute('popover')
  })
}

for (const hostExpansion of [false, true]) {
  test(`${hostExpansion ? '宿主展开' : '全屏回退'}：覆盖原文形状后，原生点击不会拾取背后的衬底边缘`, async ({page}) => {
    if (hostExpansion) await installExpansionHost(page)
    const table = await setupTableEdge(page, {hostExpansion, rows:12, cols:6})
    const id = await page.evaluate(() => {
      const {doc} = (window as any).__tableEdge
      const shape = doc.schemas.createSnapshot('shape', ['rect'])
      return doc.placement.insertAbsoluteSnapshot(shape, {layer:'under', anchorRect:new DOMRect(220,190,80,40)})
    })
    expect(id).toBeTruthy()
    await expect(page.locator(`[data-block-id="${id}"]`)).toBeVisible()
    await page.evaluate(id => {
      const {doc,table}=(window as any).__tableEdge
      doc.selection.selectBlock(id); table.setFullscreen(true)
    },id)
    await expect(table).toHaveClass(/is-fullscreen/)
    expect(await page.evaluate(() => (window as any).__tableEdge.doc.selection.value)).toBeNull()
    const target = await page.evaluate(id => {
      const host = document.querySelector<HTMLElement>(`[data-block-id="${id}"]`)!
      const surface = host.querySelector<HTMLElement>('[data-bc-object-surface]') ?? host
      const rect = surface.getBoundingClientRect(), x = rect.left+1, y = rect.top+rect.height/2
      const hit = document.elementFromPoint(x,y)
      const {doc} = (window as any).__tableEdge
      return {x,y, expanded:!!hit?.closest('.table-block.is-fullscreen'), snapshot:JSON.stringify(doc.exportSnapshot())}
    },id)
    expect(target.expanded).toBe(true)
    await page.mouse.click(target.x,target.y)
    expect(await page.evaluate(({id,snapshot}) => {
      const {doc} = (window as any).__tableEdge
      return {picked:doc.selection.value?.firstBlockId === id, state:doc.placement.state,
        unchanged:JSON.stringify(doc.exportSnapshot()) === snapshot}
    },{id,snapshot:target.snapshot})).toEqual({picked:false,state:'idle',unchanged:true})
  })
}
