import {expect, test} from '@playwright/test'

for (const flow of [false, true]) {
  test(`fractional group geometry stays at two decimals through resize and history (${flow ? 'flow' : 'absolute'})`, async ({page}) => {
    await page.setViewportSize({width: 1200, height: 900})
    await page.routeWebSocket('**', socket => socket.close())
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)
        ? route.abort() : route.continue()
    })
    await page.goto('/')
    await page.getByRole('button', {name: '初始化', exact: true}).click()
    await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
    const ids = await page.evaluate(async flow => {
      const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const viewport = document.createElement('div')
      viewport.id = 'group-precision-fixture'
      viewport.style.cssText = 'position:fixed;left:30px;top:30px;width:900px;height:650px;padding:60px;box-sizing:border-box;overflow:auto;background:white;z-index:20000'
      const mount = document.createElement('div'); viewport.append(mount); document.body.append(viewport)
      const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(), plugins: [], readonly: false,
        virtualization: {enabled: false}, scrollContainer: viewport, interaction: {experience: flow ? 'light' : 'mixed'}})
      doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: []}, mount)
      const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100
      canvas.getContext('2d')!.fillRect(0, 0, 200, 100)
      const image = doc.schemas.createSnapshot('image', [{src: canvas.toDataURL(), wr: 29.1234, ar: 1.234567}])
      const shape = doc.schemas.createSnapshot('shape', ['rectangle'])
      Object.assign(shape.props, {width: 103.12345, height: 47.67891, rotation: flow ? -37.7 : 37.7})
      const imageId = doc.placement.insertAbsoluteSnapshot(image, {anchorRect: null})
      const shapeId = doc.placement.insertAbsoluteSnapshot(shape, {anchorRect: null})
      doc.crud.updateBlockProps(imageId, {position: '100.12 80.34'})
      doc.crud.updateBlockProps(shapeId, {position: '350.46 80.34'})
      const imageBefore = doc.objectSizing.resolveForBlock(imageId, 'image', doc.model.getProps(imageId))
      const groupId = doc.placement.group([imageId, shapeId])
      if (!groupId) throw new Error('Cannot group precision fixture')
      if (flow) doc.placement.setMode(groupId, 'relative')
      await doc.navigateToBlock(groupId)
      doc.selection.selectBlock(groupId)
      for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      doc.crud.undoManager.clearHistory()
      ;(window as any).groupPrecisionDoc = doc
      return {groupId: groupId as string, imageId: imageId as string, shapeId: shapeId as string, imageBefore}
    }, flow)
    const group = page.locator(`#group-precision-fixture [data-block-id="${ids.groupId}"]`)
    const snapshot = () => page.evaluate(id => (window as any).groupPrecisionDoc.model.toSnapshot(id), ids.groupId)
    const expectPrecision = (snapshot: any, members: boolean) => {
      for (const props of [snapshot.props, ...(members ? snapshot.children.filter((child: any) => child.flavour === 'shape').map((child: any) => child.props) : [])]) {
        for (const key of ['width', 'height']) expect(String(props[key])).toMatch(/^\d+(?:\.\d{1,2})?$/)
      }
      for (const child of [snapshot, ...snapshot.children]) if (child.props.position) {
        expect(child.props.position).toMatch(/^-?\d+(?:\.\d{1,2})? -?\d+(?:\.\d{1,2})?$/)
      }
    }
    const imageSize = () => page.evaluate(id => {
      const doc = (window as any).groupPrecisionDoc
      return doc.objectSizing.resolveForBlock(id, 'image', doc.model.getProps(id))
    }, ids.imageId)
    const groupedImage = await imageSize()
    expect(groupedImage.width).toBeCloseTo(ids.imageBefore.width, 2)
    expect(groupedImage.height).toBeCloseTo(ids.imageBefore.height, 2)
    expect(groupedImage.ar).toBe(1.234567)
    const before = await snapshot()
    expectPrecision(before, false)
    await page.evaluate(id => {
      const doc = (window as any).groupPrecisionDoc
      const rotation = doc.model.getProps(id).rotation
      // Repeat the ordinary member geometry path; member deletion uses its
      // own structural repair entry point.
      for (let i = 0; i < 5; i++) doc.placement.updateObjectGeometry(id, {rotation})
    }, ids.shapeId)
    expect(await snapshot()).toEqual(before)
    const bounds = (await group.boundingBox())!
    const handle = (await group.locator(':scope > shape-resizer [data-handle="south-east"]').boundingBox())!
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + handle.width / 2 + bounds.width * .137,
      handle.y + handle.height / 2 + bounds.height * .137, {steps: 5})
    expect(await snapshot()).toEqual(before)
    await expect.poll(async () => (await group.boundingBox())!.width).toBeGreaterThan(bounds.width)
    await page.mouse.up()
    const grown = await snapshot()
    expect(grown).not.toEqual(before)
    expectPrecision(grown, true)
    // Independent centipixel rounding of the outer axes may change the derived
    // ratio slightly; the resolved image must retain the preview's scale.
    const grownImage = await imageSize()
    expect(grownImage.width).toBeCloseTo(groupedImage.width * 1.137, 1)
    expect(grownImage.height).toBeCloseTo(groupedImage.height * 1.137, 1)
    expect(String(grownImage.ar)).toMatch(/^\d+(?:\.\d{1,6})?$/)
    await page.evaluate(() => (window as any).groupPrecisionDoc.crud.undoManager.undo())
    await expect.poll(snapshot).toEqual(before)
    await page.evaluate(() => (window as any).groupPrecisionDoc.crud.undoManager.redo())
    await expect.poll(snapshot).toEqual(grown)
    const frame = (await group.boundingBox())!
    await page.evaluate(() => {
      const previous = (window as any).groupPrecisionDoc
      const root = JSON.parse(JSON.stringify(previous.model.toSnapshot(previous.rootId)))
      const mount = document.createElement('div')
      const oldMount = previous.root.hostElement.parentElement
      document.querySelector('#group-precision-fixture')!.append(mount)
      const doc = new previous.constructor({...previous.config, yDoc: new previous.yDoc.constructor()})
      doc.initBySnapshot(root, mount)
      previous.destroy(); oldMount?.remove()
      ;(window as any).groupPrecisionDoc = doc
    })
    await expect.poll(snapshot).toEqual(grown)
    await expect.poll(async () => (await group.boundingBox())!.width).toBeCloseTo(frame.width, 1)
    await expect.poll(async () => (await group.boundingBox())!.height).toBeCloseTo(frame.height, 1)
    if (!flow) {
      const imageBeforeUngroup = await imageSize()
      await page.evaluate(id => (window as any).groupPrecisionDoc.placement.ungroup(id), ids.groupId)
      const ungroupedImage = await imageSize()
      expect(ungroupedImage.width).toBeCloseTo(imageBeforeUngroup.width, 2)
      expect(ungroupedImage.height).toBeCloseTo(imageBeforeUngroup.height, 2)
      expect(ungroupedImage.ar).toBe(imageBeforeUngroup.ar)
    }
  })
}
