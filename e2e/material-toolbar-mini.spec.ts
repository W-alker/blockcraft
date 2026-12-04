import {expect, test} from '@playwright/test'

for (const flavour of ['date-card', 'weather', 'person-card']) {
  test(`${flavour} 迷你栏收起、重选、二级布局与只读清理`, async ({page}) => {
    await page.routeWebSocket('**', socket => socket.close())
    await page.goto('/')
    await page.getByRole('button', {name: '初始化', exact: true}).click()
    const id = await page.evaluate(async flavour => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const snap = doc.schemas.createSnapshot(flavour, [])
      if (flavour === 'date-card') snap.props = {style: 'masthead', date: '2026-09-21T10:00'}
      if (flavour === 'weather') snap.props = {date: '2026-09-21', frozen: {tone: 'cloudy', temp: 24, condition: '多云', location: '杭州'}}
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [snap])
      await doc.navigateToBlock(snap.id)
      doc.selection.selectBlock(snap.id)
      return snap.id
    }, flavour)
    const toolbar = page.locator('bc-material-toolbar')
    const layout = toolbar.getByRole('button', {name: '布局', exact: true})
    await expect(layout).toBeVisible()
    await layout.click()
    await expect(toolbar.getByLabel('物料布局', {exact: true})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(layout).toBeFocused()
    await expect(toolbar.getByLabel('物料布局', {exact: true})).toHaveCount(0)
    await layout.click()
    await toolbar.getByRole('button', {name: '收起物料工具栏', exact: true}).click()
    await expect(layout).toHaveCount(0)
    await expect(toolbar.getByLabel('物料布局', {exact: true})).toHaveCount(0)
    await page.mouse.click(10, 10)
    await expect(toolbar).toHaveCount(0)
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.root.hostElement.focus({preventScroll: true})
      doc.selection.selectBlock(id)
    }, id)
    await toolbar.getByRole('button', {name: '展开物料工具栏', exact: true}).click()
    await expect(layout).toBeVisible()
    await expect(toolbar.getByLabel('物料布局', {exact: true})).toHaveCount(0)
    if (flavour !== 'person-card') {
      await toolbar.getByRole('button', {name: flavour === 'date-card' ? '日期设置' : '天气样式与配色', exact: true}).click()
      const panel = toolbar.locator('.material-toolbar__settings')
      await expect(panel).toBeVisible()
      await page.setViewportSize({width: 720, height: 600})
      await expect.poll(async () => panel.evaluate(el => {
        const box = el.getBoundingClientRect()
        const footer = el.querySelector('footer')!.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && footer.bottom <= box.bottom + 1
      })).toBe(true)
      await page.screenshot({path: `/tmp/material-mini-${flavour}.png`})
      await toolbar.getByRole('button', {name: '收起物料工具栏', exact: true}).click()
      await expect(panel).toHaveCount(0)
    }
    await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.toggleReadonly(true))
    await expect(toolbar).toHaveCount(0)
  })
}
