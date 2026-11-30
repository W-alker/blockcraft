import {expect, test} from '@playwright/test'

test.use({viewport: {width: 1800, height: 1000}})

for (const flavour of ['date-card', 'weather', 'person-card']) {
  test(`${flavour} 整块选区驱动显示、指针重选与选区退出`, async ({page}, testInfo) => {
    await page.routeWebSocket('**', socket => socket.close())
    await page.route('**/api/worker/link-preview**', route => route.fulfill({
      status: 200, contentType: 'application/json', body: '{}',
      headers: {'access-control-allow-origin': '*'},
    }))
    await page.goto('/')
    await page.getByRole('button', {name: '初始化', exact: true}).click()
    await page.waitForFunction(() => (window as any).ng?.getComponent(
      document.querySelector('block-craft-editor'))?.doc?.isInitialized)
    const id = await page.evaluate(async flavour => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const snapshot = doc.schemas.createSnapshot(flavour, [])
      if (flavour === 'date-card') snapshot.props = {...snapshot.props, style: 'masthead', date: '2026-11-30T10:00'}
      if (flavour === 'weather') snapshot.props = {...snapshot.props, date: '2026-11-30', frozen: {
        tone: 'cloudy', temp: 24, condition: '多云', location: '杭州', high: 27, low: 19,
      }}
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
      await doc.navigateToBlock(snapshot.id)
      doc.selection.blur()
      const events: unknown[] = []
      const selection = () => doc.selection.value?.toJSON() ?? null
      doc.selection.selectionChange$.subscribe(() => events.push({type: 'model', selection: selection()}))
      for (const type of ['pointerdown', 'mousedown', 'selectionchange', 'focusin']) {
        document.addEventListener(type, event => events.push({type, target: (event.target as Element)?.nodeName, selection: selection()}), true)
      }
      ;(window as any).__materialClick = {doc, events}
      return snapshot.id as string
    }, flavour)
    const block = page.locator(`block-craft-editor [data-block-id="${id}"]`)
    const toolbar = page.locator('bc-material-toolbar')
    try {
      await page.evaluate(id => (window as any).__materialClick.doc.selection.selectBlock(id), id)
      await expect(toolbar).toBeVisible()
      await page.evaluate(() => (window as any).__materialClick.doc.selection.blur())
      await expect(toolbar).toHaveCount(0)
      await block.click()
      await expect(toolbar).toBeVisible()
      await block.click()
      await expect(toolbar).toBeVisible()
      await expect.poll(() => page.evaluate(() => {
        const {doc} = (window as any).__materialClick
        return doc.selection.value?.toJSON()
      })).toMatchObject({anchor: {blockId: id, type: 'selected'}, head: {blockId: id, type: 'selected'}})
      await page.evaluate(() => {
        const {doc} = (window as any).__materialClick
        const paragraph = doc.schemas.createSnapshot('paragraph', ['移出物料选区'])
        doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
        doc.selection.selectBlock(paragraph.id)
      })
      await expect(toolbar).toHaveCount(0)
    } finally {
      const state = await page.evaluate(() => {
        const {doc, events} = (window as any).__materialClick
        const plugin = doc.plugins.find((plugin: any) => plugin.name === 'material-toolbar')
        const pane = document.querySelector('bc-material-toolbar')?.closest('.cdk-overlay-pane') as HTMLElement | null
        return {
          selection: doc.selection.value?.toJSON(), readonly: doc.isReadonly,
          policy: plugin && doc.interaction.get(plugin.interactionConfigs[0]),
          active: plugin?.active?.id, timer: plugin?.timer !== undefined,
          attached: plugin?.overlay?.hasAttached(), collapsed: plugin?.toolbarState.collapsed(),
          pane: pane && {visibility: getComputedStyle(pane).visibility, rect: pane.getBoundingClientRect().toJSON()},
          events: events.slice(-30),
        }
      })
      await testInfo.attach('material-click-state', {body: JSON.stringify(state, null, 2), contentType: 'application/json'})
    }
  })
}
