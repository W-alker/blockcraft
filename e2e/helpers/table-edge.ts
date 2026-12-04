import {expect, type Page} from '@playwright/test'

export async function setupTableEdge(page: Page, options: {scale?: number; rows?: number; cols?: number; width?: number; contextMenu?: boolean; hostExpansion?: boolean} = {}) {
  page.on('pageerror', error => console.log('PAGEERROR', error.message))
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname) ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  await page.evaluate(({scale = 1, rows = 4, cols = 4, width = 900, contextMenu = false, hostExpansion = false}) => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const viewport = document.createElement('div')
    width = Math.min(width, window.innerWidth-48)
    viewport.id = 'table-edge-viewport'
    viewport.style.cssText = `position:fixed;left:24px;top:32px;width:${width}px;height:660px;overflow:auto;background:white;z-index:100`
    const mount = document.createElement('div')
    mount.style.cssText = `width:${Math.min(640,width-72)}px;margin-left:36px;padding-top:48px`
    viewport.appendChild(mount); document.body.appendChild(viewport)
    const table = source.schemas.createSnapshot('table', [rows, cols, Array.from({length: rows}, (_, r) => Array.from({length: cols}, (_, c) => `${r+1}:${c+1} 项目内容`))])
    delete table.props.columnSizing
    table.props.colWidths = Array(cols).fill(135)
    const root = source.schemas.createSnapshot('root', ['table-edge-test', [table]])
    const parentInjector = source.config.injector
    const expansion = hostExpansion ? (window as any).__createTableExpansionHost(source, viewport) : null
    const injector = expansion ? {get: (token: any, ...args: any[]) => token.toString() === 'InjectionToken BLOCK_EXPANSION_HOST'
      ? expansion : parentInjector.get(token, ...args)} : parentInjector
    const doc = new source.constructor({...source.config, injector, yDoc: new source.yDoc.constructor(), docId: root.id,
      plugins: ['block-controller', ...(contextMenu ? ['context-menu'] : [])].map(name=>new (source.plugins.find((plugin:any)=>plugin.name===name).constructor)()), scrollContainer: viewport, readonly: false, virtualization: {enabled: false}})
    doc.initBySnapshot(root, mount)
    const spacer = document.createElement('div'); spacer.style.height='1400px'; viewport.appendChild(spacer)
    doc.viewScale.attach(mount); doc.viewScale.setScale(scale)
    ;(window as any).__tableEdge = {doc, table: doc.getBlockById(table.id), viewport, mount}
    doc.crud.undoManager.clearHistory()
    // Keep this fixture independent of the playground document and its overlays.
    source.destroy()
  }, options)
  const table = page.locator('[data-block-id="table-edge-test"] .table-block')
  await expect(table).toBeVisible()
  return table
}

export const edgeUI = (page: Page) => page.locator('bc-table-edge-controls')
export const cellDot = (page: Page) => edgeUI(page).getByRole('button', {name: '单元格选区操作'})
export const edgeMenu = (page: Page) => page.locator('table-structure-toolbar')
export const subMenu = (page: Page) => page.locator('table-structure-submenu')
export async function hoverCell(page: Page, row: number, col: number) {
  const box = await page.locator('[data-block-id="table-edge-test"] tbody > tr').nth(row).locator('td').nth(col).boundingBox()
  if (!box) throw new Error('cell not rendered')
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2)
  await expect(edgeUI(page).getByRole('button', {name: '行操作，拖动可移动行'})).toBeVisible()
}
