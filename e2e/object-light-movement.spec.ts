import {expect, test, type Page} from '@playwright/test'

async function fixture(page: Page, flavour: string, absolute: boolean) {
  await page.setViewportSize({width: 1200, height: 900})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async ({flavour, absolute}) => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const viewport = document.createElement('div')
    viewport.id = 'light-movement-fixture'
    viewport.style.cssText = 'position:fixed;left:30px;top:30px;width:950px;height:750px;padding:60px;box-sizing:border-box;overflow:auto;background:white;z-index:20000'
    const mount = document.createElement('div')
    viewport.append(mount); document.body.append(viewport)
    const Format = source.plugins.find((plugin: any) => plugin.name === 'object-format-toolbar').constructor
    const Drag = source.plugins.find((plugin: any) => plugin.name === 'ObjectDrag').constructor
    const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(),
      plugins: [new Format(), new Drag()], readonly: false, virtualization: {enabled: false},
      scrollContainer: viewport, interaction: {experience: 'light'}})
    const props = {width: 300, height: 150}
    const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 150
    const child = doc.schemas.createSnapshot('text-box', ['组内文字', {...props, width: 230, height: 80, position: '20 20'}])
    const args = flavour === 'shape' ? ['rectangle', '形状文字']
      : ['text-box', 'word-art'].includes(flavour) ? ['对象文字', props]
      : flavour === 'image' ? [{src: canvas.toDataURL(), wr: 40, ar: 2}]
      : flavour === 'object-group' ? [props, [child]] : []
    const target = doc.schemas.createSnapshot(flavour, args)
    if (flavour !== 'image') target.props = {...target.props, ...props}
    const after = [doc.schemas.createSnapshot('paragraph', ['排序目标一']), doc.schemas.createSnapshot('paragraph', ['排序目标二'])]
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [target, ...after]}, mount)
    source.destroy()
    for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (absolute) {
      doc.placement.setMode(doc.getBlockById(target.id), 'absolute')
      doc.placement.updateAbsolute(target.id, {x: 40, y: 100})
    }
    doc.root.hostElement.focus({preventScroll: true})
    doc.selection.blur()
    doc.crud.undoManager.clearHistory()
    ;(window as any).lightMovementDoc = doc
    return {id: target.id as string, after: after[1].id as string}
  }, {flavour, absolute})
}

for (const flavour of ['text-box', 'word-art', 'shape', 'image', 'sticker', 'object-group']) {
  for (const absolute of [false, true]) {
    test(`light moves ${flavour} using its existing entry (${absolute ? 'absolute' : 'flow'})`, async ({page}) => {
      const {id, after} = await fixture(page, flavour, absolute)
      const root = page.locator('#light-movement-fixture [data-blockcraft-root]')
      const block = page.locator(`#light-movement-fixture [data-block-id="${id}"]`)
      await expect(root).toHaveAttribute('data-bc-interaction-move-existing-blocks', 'true')
      await expect(root).toHaveAttribute('data-bc-interaction-hover-controls', 'false')
      await expect(block.locator('[data-bc-object-floating-handle]:visible')).toHaveCount(0)
      const snapshot = () => page.evaluate(id => (window as any).lightMovementDoc.model.toSnapshot(id), id)
      const order = () => page.evaluate(() => (window as any).lightMovementDoc.model.toSnapshot((window as any).lightMovementDoc.rootId).children.map((child: any) => child.id))
      const before = await snapshot()
      const beforeOrder = await order()
      const entry = async (selected = false) => {
        await page.evaluate(({id, selected}) => {
          const doc = (window as any).lightMovementDoc
          if (selected) doc.selection.selectBlock(id)
          else doc.selection.blur()
        }, {id, selected})
        const surface = flavour === 'object-group' ? block
          : block.locator(':scope > [data-bc-object-surface], :scope > [data-bc-print-visual-surface], [data-bc-object-drag-surface]').first()
        const bounds = (await surface.boundingBox())!
        return {x: bounds.x + bounds.width + (flavour === 'object-group' ? 4 : -1), y: bounds.y + bounds.height * .3}
      }
      const drag = async (selected = false) => {
        const point = await entry(selected)
        await page.mouse.move(point.x, point.y)
        await page.mouse.down()
        if (absolute) await page.mouse.move(point.x + 32, point.y + 20, {steps: 5})
        else {
          const target = (await page.locator(`#light-movement-fixture [data-block-id="${after}"]`).boundingBox())!
          await page.mouse.move(point.x + 10, point.y + 10, {steps: 3})
          await page.mouse.move(target.x + target.width / 2, target.y + target.height - 1, {steps: 8})
        }
      }
      await drag()
      await page.mouse.up()
      if (absolute) {
        await expect.poll(async () => (await snapshot()).props.position).not.toEqual(before.props.position)
        expect((await snapshot()).props.width).toEqual(before.props.width)
        expect((await snapshot()).props.height).toEqual(before.props.height)
      } else await expect.poll(order).not.toEqual(beforeOrder)
      const moved = await snapshot(), movedOrder = await order()
      await page.evaluate(() => (window as any).lightMovementDoc.crud.undoManager.undo())
      expect(await snapshot()).toEqual(before)
      expect(await order()).toEqual(beforeOrder)
      await page.evaluate(() => (window as any).lightMovementDoc.crud.undoManager.redo())
      expect(await snapshot()).toEqual(moved)
      expect(await order()).toEqual(movedOrder)
      await page.evaluate(() => (window as any).lightMovementDoc.crud.undoManager.undo())
      const bounds = (await block.boundingBox())!
      await drag(true)
      if (absolute) await expect.poll(async () => (await block.boundingBox())!.x).toBeCloseTo(bounds.x + 32, 0)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      expect(await snapshot()).toEqual(before)
      expect(await order()).toEqual(beforeOrder)
      if (absolute) {
        for (const guard of ['disabled', 'locked']) {
          await page.evaluate(({id, guard}) => {
            const doc = (window as any).lightMovementDoc
            if (guard === 'disabled') doc.interaction.setOverrides({native: {moveExistingBlocks: false}})
            else { doc.interaction.setOverrides({}); doc.setBlockReadonly(id, true) }
          }, {id, guard})
          const guarded = await snapshot()
          await drag()
          await page.mouse.up()
          expect(await snapshot()).toEqual(guarded)
        }
        await page.evaluate(id => (window as any).lightMovementDoc.setBlockReadonly(id, false), id)
      }
      if (['text-box', 'word-art', 'shape', 'object-group'].includes(flavour)) {
        const position = (await snapshot()).props.position
        if (flavour === 'object-group') await block.locator('.edit-container').first().click()
        await block.locator('.edit-container').first().click()
        await expect.poll(() => page.evaluate(() => (window as any).lightMovementDoc.selection.value?.anchor.type)).toBe('text')
        await page.keyboard.type('EDIT')
        await expect(block.locator('.edit-container').first()).toContainText('EDIT')
        expect((await snapshot()).props.position).toEqual(position)
        if (flavour === 'object-group') {
          await expect(block).toHaveCSS('outline-style', 'none')
          await expect(block.locator(':scope > shape-resizer:visible')).toHaveCount(0)
        }
      }
    })
  }
}
