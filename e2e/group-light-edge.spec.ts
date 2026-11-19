import {expect, test} from '@playwright/test'

for (const absolute of [false, true]) {
  test(`light group edges with movement disabled still select (${absolute ? 'absolute' : 'flow'})`, async ({page}) => {
    await page.setViewportSize({width: 1200, height: 800})
    await page.routeWebSocket('**', socket => socket.close())
    await page.goto('/')
    await page.getByRole('button', {name: '初始化', exact: true}).click()
    await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
    const id = await page.evaluate(async absolute => {
      const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const viewport = document.createElement('div')
      viewport.id = 'light-group-edge-fixture'
      viewport.style.cssText = 'position:fixed;left:30px;top:30px;width:900px;height:500px;padding:50px;box-sizing:border-box;overflow:auto;background:white;z-index:20000'
      const mount = document.createElement('div')
      viewport.append(mount); document.body.append(viewport)
      const Format = source.plugins.find((plugin: any) => plugin.name === 'object-format-toolbar').constructor
      const Drag = source.plugins.find((plugin: any) => plugin.name === 'ObjectDrag').constructor
      const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(),
        plugins: [new Format(), new Drag()], readonly: false, virtualization: {enabled: false},
        scrollContainer: viewport, interaction: {experience: 'light', overrides: {native: {moveExistingBlocks: false}}}})
      const child = doc.schemas.createSnapshot('text-box', ['组合内部正文', {width: 280, height: 100, position: '30 30'}])
      const group = doc.schemas.createSnapshot('object-group', [{width: 520, height: 220}, [child]])
      doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [group]}, mount)
      source.destroy()
      for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      if (absolute) doc.placement.setMode(doc.getBlockById(group.id), 'absolute')
      doc.root.hostElement.focus({preventScroll: true})
      doc.selection.selectBlock(group.id)
      ;(window as any).lightGroupEdgeDoc = doc
      return group.id as string
    }, absolute)
    const group = page.locator(`#light-group-edge-fixture [data-block-id="${id}"]`)
    const text = group.locator('.edit-container').first()
    const snapshot = () => page.evaluate(id => (window as any).lightGroupEdgeDoc.model.toSnapshot(id), id)
    const before = await snapshot()
    for (const edge of ['north', 'east', 'south', 'west']) {
      await text.click()
      await expect.poll(() => page.evaluate(() => (window as any).lightGroupEdgeDoc.selection.value?.anchor.type)).toBe('text')
      const bounds = (await group.boundingBox())!
      const x = edge === 'east' ? bounds.x + bounds.width + 4 : edge === 'west' ? bounds.x - 4 : bounds.x + bounds.width * .6
      const y = edge === 'south' ? bounds.y + bounds.height + 4 : edge === 'north' ? bounds.y - 4 : bounds.y + bounds.height * .7
      expect(await page.evaluate(({x, y}) => document.elementFromPoint(x, y)?.classList.contains('object-group-block__move-edge'), {x, y})).toBe(true)
      await page.mouse.click(x, y)
      await expect.poll(() => page.evaluate(() => {
        const selection = (window as any).lightGroupEdgeDoc.selection.value
        return {type: selection?.anchor.type, id: selection?.anchor.blockId}
      })).toEqual({type: 'selected', id})
      await expect(group.locator(':scope > shape-resizer > .shape-resizer__frame')).toHaveCSS('outline-style', 'solid')
      await expect(group.locator(`:scope > [data-move-edge="${edge}"]`)).toHaveCSS('cursor', 'default')
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 20, y + 10, {steps: 3})
      await page.mouse.up()
      expect(await snapshot()).toEqual(before)
    }
    await page.locator('#light-group-edge-fixture').screenshot({path: test.info().outputPath('light-group-edge-selection.png')})
    await page.evaluate(() => {
      const doc = (window as any).lightGroupEdgeDoc
      doc.interaction.setExperience('mixed')
      doc.crud.undoManager.stopCapturing()
    })
    if (absolute) {
      const bounds = (await group.boundingBox())!
      const x = bounds.x + bounds.width + 4, y = bounds.y + bounds.height * .7
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 20, y + 10, {steps: 5})
      await page.mouse.up()
      await expect.poll(async () => (await snapshot()).props.position).not.toEqual(before.props.position)
      await page.evaluate(() => (window as any).lightGroupEdgeDoc.crud.undoManager.undo())
      expect(await snapshot()).toEqual(before)
    } else {
      await expect(group.locator(':scope > .object-group-block__move-edge:visible')).toHaveCount(0)
    }
  })
}
