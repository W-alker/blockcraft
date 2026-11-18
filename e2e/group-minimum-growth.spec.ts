import {expect, test} from '@playwright/test'

for (const flow of [false, true]) for (const handle of ['east', 'south-east']) {
  for (const member of [{size: 7.999, rotation: 0}, {size: 4, rotation: 45}, {size: 4, rotation: 90}]) {
    test(`group grows again after a minimum (${flow ? 'flow' : 'absolute'}, ${handle}, ${member.size}px ${member.rotation}deg)`, async ({page}) => {
      await page.setViewportSize({width: 1200, height: 900})
      await page.routeWebSocket('**', socket => socket.close())
      // Demo iframes can steal window focus while this isolated editor is
      // dragging. Keep this geometry regression independent of live sites.
      await page.route('**/*', route => {
        const url = new URL(route.request().url())
        const external = ['http:', 'https:'].includes(url.protocol) &&
          !['127.0.0.1', 'localhost'].includes(url.hostname)
        return external ? route.abort() : route.continue()
      })
      await page.goto('/')
      await page.getByRole('button', {name: '初始化', exact: true}).click()
      await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
      const ids = await page.evaluate(async ({flow, member}) => {
        const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
        const viewport = document.createElement('div')
        viewport.id = 'group-minimum-fixture'
        viewport.style.cssText = 'position:fixed;left:30px;top:30px;width:900px;height:600px;padding:60px;box-sizing:border-box;overflow:auto;background:white;z-index:20000'
        const mount = document.createElement('div'); viewport.append(mount); document.body.append(viewport)
        const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(), plugins: [],
          readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
        doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: []}, mount)
        const small = doc.schemas.createSnapshot('shape', ['rectangle'])
        Object.assign(small.props, {width: member.size, height: member.size, rotation: member.rotation})
        const big = doc.schemas.createSnapshot('shape', ['rectangle'])
        Object.assign(big.props, {width: 40, height: 40})
        const smallId = doc.placement.insertAbsoluteSnapshot(small, {anchorRect: null})
        const bigId = doc.placement.insertAbsoluteSnapshot(big, {anchorRect: null})
        doc.crud.updateBlockProps(smallId, {position: '80 80'})
        doc.crud.updateBlockProps(bigId, {position: '120 80'})
        const groupId = doc.placement.group([smallId, bigId])
        if (!groupId) throw new Error('Cannot group minimum fixture')
        await doc.navigateToBlock(groupId)
        if (flow) doc.placement.setMode(groupId, 'relative')
        for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        doc.selection.selectBlock(groupId)
        doc.crud.undoManager.clearHistory()
        ;(window as any).minimumGrowthDoc = doc
        return {groupId: groupId as string, smallId: smallId as string}
      }, {flow, member})
      const group = page.locator(`#group-minimum-fixture [data-block-id="${ids.groupId}"]`)
      const small = page.locator(`#group-minimum-fixture [data-block-id="${ids.smallId}"] .shape-block__shell`)
      const snapshot = () => page.evaluate(id => (window as any).minimumGrowthDoc.model.toSnapshot(id), ids.groupId)
      const before = await snapshot()
      const drag = async (scale: number) => {
        await page.evaluate(async id => {
          const doc = (window as any).minimumGrowthDoc
          doc.selection.selectBlock(id); doc.crud.undoManager.stopCapturing()
          // Model assertions can finish before Angular paints the preceding
          // resize/history result; read handle coordinates from the new frame.
          for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        }, ids.groupId)
        const bounds = (await group.boundingBox())!
        const knob = (await group.locator(`:scope > shape-resizer [data-handle="${handle}"]`).boundingBox())!
        await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2)
        expect(await page.evaluate(({x, y}) => document.elementFromPoint(x, y)?.closest('shape-resizer')
          ?.parentElement?.getAttribute('data-block-id'), {x: knob.x + knob.width / 2, y: knob.y + knob.height / 2})).toBe(ids.groupId)
        await page.mouse.down()
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
        await page.mouse.move(knob.x + knob.width / 2 + bounds.width * (scale - 1),
          knob.y + knob.height / 2 + (handle === 'east' ? 0 : bounds.height * (scale - 1)), {steps: 5})
      }
      await drag(1.25)
      expect(await snapshot()).toEqual(before)
      await expect.poll(() => small.evaluate(element => {
        const style = getComputedStyle(element)
        return parseFloat(style.width) + parseFloat(style.height)
      })).toBeGreaterThan(16)
      await page.mouse.up()
      const grown = await snapshot()
      const smallProps = () => page.evaluate(id => (window as any).minimumGrowthDoc.model.getProps(id), ids.smallId)
      expect(Math.max((await smallProps()).width, (await smallProps()).height)).toBeGreaterThan(8)
      await page.evaluate(() => (window as any).minimumGrowthDoc.crud.undoManager.undo())
      await expect.poll(snapshot).toEqual(before)
      await page.evaluate(() => (window as any).minimumGrowthDoc.crud.undoManager.redo())
      await expect.poll(snapshot).toEqual(grown)
      await drag(.1)
      await page.mouse.up()
      await expect.poll(async () => (await smallProps()).width).toBe(8)
      await expect.poll(async () => (await smallProps()).height).toBe(8)
      await drag(1.25)
      await page.mouse.up()
      await expect.poll(async () => Math.max((await smallProps()).width, (await smallProps()).height)).toBeGreaterThan(8)
    })
  }
}
