import {expect, test} from '@playwright/test'
import {setupTableEdge, cellDot, edgeMenu} from './helpers/table-edge'

for (const scale of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
  test(`文档缩放 ${scale}：单元格圆点使用可视坐标且操作不改变正文`, async ({page}) => {
    const table = await setupTableEdge(page,{scale})
    const first=table.locator('tbody td').first()
    await first.locator('.paragraph-block').click()
    await expect(cellDot(page)).toBeVisible()
    const p=(await first.locator('.paragraph-block').boundingBox())!
    const rowLine=(await page.locator('bc-table-edge-controls table-row-bar .handle-line').boundingBox())!
    const colLine=(await page.locator('bc-table-edge-controls table-col-bar .handle-line').boundingBox())!
    expect(rowLine.x+rowLine.width).toBeLessThanOrEqual(p.x+1)
    expect(colLine.y+colLine.height).toBeLessThanOrEqual(p.y+1)
    await expect.poll(async () => {
      const [dot,cell]=await Promise.all([cellDot(page).boundingBox(),first.boundingBox()])
      return Math.abs(dot!.x+dot!.width/2-cell!.x-cell!.width)
    }).toBeLessThan(2)
    const before=await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))
    await cellDot(page).click()
    await expect(edgeMenu(page)).toBeVisible()
    await page.evaluate(() => (window as any).__tableEdge.viewport.scrollTop=30)
    await expect(edgeMenu(page)).toBeVisible()
    expect(await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))).toBe(before)
  })
}
for (const scale of [.75,1.5]) {
  test(`文档缩放 ${scale}：横向滚出目标关闭菜单，返回后入口可恢复`, async ({page}) => {
    const table=await setupTableEdge(page,{scale,cols:8})
    await table.locator('.paragraph-block').first().click()
    await cellDot(page).click(); await expect(edgeMenu(page)).toBeVisible()
    await table.locator('.table-scrollable').evaluate(el => el.scrollLeft=300)
    await expect(edgeMenu(page)).toHaveCount(0)
    await table.locator('.table-scrollable').evaluate(el => el.scrollLeft=0)
    await expect(cellDot(page)).toBeVisible()
  })
}
