import {expect, test} from '@playwright/test'

for (const flavour of ['text-box', 'word-art', 'shape', 'image', 'sticker', 'render-unit', 'person-card', 'date-card', 'weather']) {
  const hasTextEdges = ['text-box', 'word-art', 'shape'].includes(flavour)
  for (const absolute of hasTextEdges ? [false, true] : [false]) {
    test(`${flavour} light edges with movement disabled select without moving (${absolute ? 'absolute' : 'flow'})`, async ({page}) => {
      await page.setViewportSize({width: 1200, height: 800})
      await page.routeWebSocket('**', socket => socket.close())
      await page.goto('/')
      await page.getByRole('button', {name: '初始化', exact: true}).click()
      await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
      const id = await page.evaluate(async ({flavour, absolute}) => {
        const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
        const viewport = document.createElement('div')
        viewport.id = 'light-object-edge-fixture'
        viewport.style.cssText = 'position:fixed;left:30px;top:30px;width:900px;height:550px;padding:60px;box-sizing:border-box;overflow:auto;background:white;z-index:20000'
        const mount = document.createElement('div')
        viewport.append(mount); document.body.append(viewport)
        const Format = source.plugins.find((plugin: any) => plugin.name === 'object-format-toolbar').constructor
        const Drag = source.plugins.find((plugin: any) => plugin.name === 'ObjectDrag').constructor
        const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(),
          plugins: [new Format(), new Drag()], readonly: false, virtualization: {enabled: false},
          scrollContainer: viewport, interaction: {experience: 'light', overrides: {
            native: {moveExistingBlocks: false, ...(flavour === 'image' && !absolute ? {flowMediaControls: false} : {})},
          }}})
        const props = {width: 300, height: 160}
        const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 160
        const args = flavour === 'shape' ? ['rectangle', '正文保持可编辑']
          : ['text-box', 'word-art'].includes(flavour) ? ['正文保持可编辑', props]
          : flavour === 'image' ? [{src: canvas.toDataURL(), wr: 40, ar: 300 / 160}]
          : flavour === 'render-unit' ? [{}, props] : []
        const target = doc.schemas.createSnapshot(flavour, args)
        if (flavour !== 'image') target.props = {...target.props, ...props}
        if (flavour === 'render-unit') target.children = [doc.schemas.createSnapshot('paragraph', ['正文保持可编辑'])]
        doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [target]}, mount)
        source.destroy()
        for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        if (absolute) doc.placement.setMode(doc.getBlockById(target.id), 'absolute')
        doc.root.hostElement.focus({preventScroll: true})
        doc.selection.blur()
        ;(window as any).lightObjectEdgeDoc = doc
        return target.id as string
      }, {flavour, absolute})
      const block = page.locator(`#light-object-edge-fixture [data-block-id="${id}"]`)
      const surface = flavour === 'render-unit' ? block : hasTextEdges
        ? block.locator(':scope > [data-bc-object-surface], :scope > [data-bc-print-visual-surface]').first()
        : block.locator('[data-bc-object-drag-surface], [data-bc-selection-interaction-frame]').first()
      const snapshot = () => page.evaluate(id => (window as any).lightObjectEdgeDoc.model.toSnapshot(id), id)
      const before = await snapshot()
      for (const edge of ['north', 'east', 'south', 'west']) {
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.selection.blur())
        const bounds = (await surface.boundingBox())!
        const x = edge === 'east' ? bounds.x + bounds.width - 1 : edge === 'west' ? bounds.x + 1 : bounds.x + bounds.width * .3
        const y = edge === 'south' ? bounds.y + bounds.height - 1 : edge === 'north' ? bounds.y + 1 : bounds.y + bounds.height * .3
        // Material side bars deliberately own resizing; do not redefine them as selection borders.
        if (await page.evaluate(({x, y}) => !!document.elementFromPoint(x, y)?.closest('mtl-scale-resizer'), {x, y})) continue
        if (hasTextEdges) expect(await page.evaluate(({x, y}) => !!document.elementFromPoint(x, y)?.closest('[data-bc-object-drag-handle]'), {x, y})).toBe(true)
        await page.mouse.click(x, y)
        await expect.poll(() => page.evaluate(() => {
          const selection = (window as any).lightObjectEdgeDoc.selection.value
          return {type: selection?.anchor.type, id: selection?.anchor.blockId}
        })).toEqual({type: 'selected', id})
        if (hasTextEdges) await expect(block.locator('shape-resizer .shape-resizer__handle:visible')).toHaveCount(8)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + 20, y + 10, {steps: 3})
        await page.mouse.up()
        expect(await snapshot()).toEqual(before)
      }
      const frame = block.locator('shape-resizer .shape-resizer__frame').first()
      if (await frame.isVisible()) {
        const bounds = (await frame.boundingBox())!
        const offset = await frame.evaluate(element => parseFloat(getComputedStyle(element).outlineOffset))
        for (const edge of ['north', 'east', 'south', 'west']) {
          const x = edge === 'east' ? bounds.x + bounds.width + offset : edge === 'west' ? bounds.x - offset : bounds.x + bounds.width * .3
          const y = edge === 'south' ? bounds.y + bounds.height + offset : edge === 'north' ? bounds.y - offset : bounds.y + bounds.height * .3
          await page.mouse.click(x, y)
          await expect.poll(() => page.evaluate(() => {
            const selection = (window as any).lightObjectEdgeDoc.selection.value
            return {type: selection?.anchor.type, id: selection?.anchor.blockId}
          })).toEqual({type: 'selected', id})
          expect(await snapshot()).toEqual(before)
        }
      }
      if (hasTextEdges || flavour === 'render-unit') {
        // The selection-only hit band must not cover any resize knob.
        for (const handle of await block.locator('shape-resizer .shape-resizer__handle').all()) {
          expect(await handle.evaluate(element => {
            const rect = element.getBoundingClientRect()
            return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('.shape-resizer__handle') === element
          })).toBe(true)
        }
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.crud.undoManager.stopCapturing())
        const handle = block.locator('shape-resizer [data-handle="south-east"]')
        const bounds = (await handle.boundingBox())!
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
        await page.mouse.down()
        await page.mouse.move(bounds.x + bounds.width / 2 + 20, bounds.y + bounds.height / 2 + 10, {steps: 5})
        await page.mouse.up()
        await expect.poll(async () => (await snapshot()).props).not.toEqual(before.props)
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.crud.undoManager.undo())
        expect(await snapshot()).toEqual(before)
      }
      if (hasTextEdges && absolute) {
        await page.evaluate(id => {
          const doc = (window as any).lightObjectEdgeDoc
          doc.interaction.setExperience('mixed')
          doc.selection.selectBlock(id)
          doc.crud.undoManager.stopCapturing()
        }, id)
        const edge = block.locator('shape-resizer [data-move-edge="east"]')
        const point = await edge.evaluate(element => {
          const rect = element.getBoundingClientRect()
          return {x: rect.x + rect.width / 2, y: rect.y + rect.height * .3}
        })
        const drag = async () => {
          await page.mouse.move(point.x, point.y)
          await page.mouse.down()
          await page.mouse.move(point.x + 24, point.y + 16, {steps: 5})
        }
        await drag()
        await page.mouse.up()
        await expect.poll(async () => (await snapshot()).props.position).not.toEqual(before.props.position)
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.crud.undoManager.undo())
        expect(await snapshot()).toEqual(before)
        await drag()
        await page.keyboard.press('Escape')
        await page.mouse.up()
        expect(await snapshot()).toEqual(before)
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.interaction.setExperience('light'))
      }
      if (['text-box', 'word-art', 'render-unit'].includes(flavour)) {
        await block.locator('.edit-container').first().click()
        await expect.poll(() => page.evaluate(() => (window as any).lightObjectEdgeDoc.selection.value?.anchor.type)).toBe('text')
      }
      if (flavour === 'shape') {
        await page.evaluate(id => {
          const doc = (window as any).lightObjectEdgeDoc
          doc.crud.updateBlockProps(id, {customGeometry: 'v1|1000 1000|nonzero|f:M200 200C400 100 600 100 800 200L800 800L200 800Z'})
          doc.selection.selectBlock(id)
          doc.getBlockById(id).setPointEditing(true)
          doc.crud.undoManager.stopCapturing()
        }, id)
        await expect(block.locator('shape-resizer .shape-resizer__move-edge:visible')).toHaveCount(0)
        await expect(block.locator('shape-resizer .shape-resizer__handle:visible')).toHaveCount(0)
        const geometry = await snapshot()
        const knob = block.locator('shape-geometry-editor button:visible').first()
        const bounds = (await knob.boundingBox())!
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
        await page.mouse.down()
        await page.mouse.move(bounds.x + bounds.width / 2 + 12, bounds.y + bounds.height / 2, {steps: 4})
        await page.mouse.up()
        await expect.poll(async () => (await snapshot()).props.customGeometry).not.toEqual(geometry.props.customGeometry)
        await page.evaluate(() => (window as any).lightObjectEdgeDoc.crud.undoManager.undo())
        expect(await snapshot()).toEqual(geometry)
      }
    })
  }
}
