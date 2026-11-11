import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page, mode: 'adjustment' | 'geometry', scale: number, rotation: number, grouped = false) {
  await page.setViewportSize({width: 1440, height: 1100})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname) ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async ({mode, scale, rotation, grouped}) => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const viewport = document.createElement('div')
    viewport.style.cssText = 'position:fixed;left:40px;top:40px;width:1180px;height:960px;overflow:auto;background:white;z-index:20'
    const mount = document.createElement('div')
    mount.style.cssText = 'padding:120px;min-height:1800px'
    viewport.append(mount); document.body.append(viewport)
    const shape = source.schemas.createSnapshot('shape', [mode === 'adjustment' ? 'frame' : 'rectangle', '缩放顶点'])
    Object.assign(shape.props, {width: 300, height: 180, rotation})
    if (mode === 'geometry') shape.props.customGeometry = 'v1|1000 1000|nonzero|f:M200 200C400 100 600 100 800 200L800 800L200 800Z'
    const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(), plugins: [],
      readonly: false, virtualization: {enabled: false}, scrollContainer: viewport})
    doc.initBySnapshot({...source.model.toSnapshot(source.rootId), children: [shape]}, mount)
    if (rotation || grouped) {
      doc.placement.setObjectLayout(shape.id, 'over')
      doc.placement.updateAbsolute(shape.id, {x: 50, y: 50})
    }
    if (grouped) {
      const other = source.schemas.createSnapshot('text-box', ['组合成员', {width: 100, height: 80}])
      doc.placement.insertAbsoluteSnapshot(other, {anchorRect: null})
      doc.placement.updateAbsolute(other.id, {x: 390, y: 80})
      const groupId = doc.placement.group([shape.id, other.id])
      if (!groupId) throw new Error('Cannot group fixture')
      const group = doc.getBlockById(groupId)
      doc.placement.updateObjectGeometry(group, {width: group.props.width * 1.2, height: group.props.height * .85, rotation: 19})
    }
    doc.viewScale.attach(mount); doc.viewScale.setScale(scale)
    source.destroy()
    await document.fonts.ready
    doc.root.hostElement.focus()
    for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    doc.selection.selectBlock(shape.id)
    const block = doc.getBlockById(shape.id)
    if (mode === 'geometry') block.setPointEditing(true)
    doc.crud.undoManager.clearHistory()
    ;(window as any).__zoomShape = {doc, id: shape.id}
    const record = (event: PointerEvent) => { (window as any).__shapePointer = {x: event.clientX, y: event.clientY} }
    window.addEventListener('pointermove', record, true)
    window.addEventListener('pointerup', record, true)
    return shape.id as string
  }, {mode, scale, rotation, grouped})
}

// HTML probe points supply an independent browser layout oracle: no SVG CTM,
// shape props, or production coordinate converter is used to calculate the drop.
async function targetPoint(page: Page, mode: string, x: number, y: number) {
  return page.locator(`shape-${mode}-editor`).evaluate((host, {x, y}) => {
    const marker = document.createElement('span')
    marker.style.cssText = `position:absolute;left:${x / 10}%;top:${y / 10}%;width:0;height:0;pointer-events:none`
    host.append(marker)
    const rect = marker.getBoundingClientRect()
    marker.remove()
    return {x: rect.x, y: rect.y}
  }, {x, y})
}

// Compare with the coordinates delivered by native PointerEvents. Engines can
// round synthetic fractional positions; those input differences are not drift.
async function deliveredTarget(page: Page, mode: string) {
  return page.locator(`shape-${mode}-editor`).evaluate((host, mode) => {
    const point = (x: number, y: number) => {
      const marker = document.createElement('span')
      marker.style.cssText = `position:absolute;left:${x / 10}%;top:${y / 10}%;width:0;height:0;pointer-events:none`
      host.append(marker)
      const rect = marker.getBoundingClientRect()
      marker.remove()
      return {x: rect.x, y: rect.y}
    }
    const p = (window as any).__shapePointer
    const origin = point(0, 0), right = point(1000, 0), bottom = point(0, 1000)
    const ax = (right.x - origin.x) / 1000, ay = (right.y - origin.y) / 1000
    const bx = (bottom.x - origin.x) / 1000, by = (bottom.y - origin.y) / 1000
    const det = ax * by - ay * bx, dx = p.x - origin.x, dy = p.y - origin.y
    const x = (by * dx - bx * dy) / det
    const y = mode === 'adjustment' ? 250 : (ax * dy - ay * dx) / det
    return {screen: point(x, y), local: {x, y}}
  }, mode)
}

for (const mode of ['adjustment', 'geometry', 'control'] as const) {
  const cases = mode === 'control' ? [.5, 2].map(scale => ({scale, rotation: 37, grouped: false}))
    : [.5, .75, 1, 1.5, 2].flatMap(scale => [0, 37].map(rotation => ({scale, rotation, grouped: false})))
  if (mode !== 'control') cases.push({scale: .75, rotation: 37, grouped: true})
  for (const {scale, rotation, grouped} of cases) {
    test(`${mode} ${scale}x ${rotation}deg${grouped ? ' grouped' : ''} follows the cursor and commits the same local point`, async ({page}) => {
      const editorMode = mode === 'control' ? 'geometry' : mode
      const id = await setup(page, editorMode, scale, rotation, grouped)
      const editor = page.locator(`[data-block-id="${id}"] shape-${editorMode}-editor`)
      const handle = editor.locator(mode === 'control' ? '.shape-geometry-editor__handle--control' : `[data-${mode}-handle-id]`).first()
      await expect(handle).toBeVisible()
      const original = await page.evaluate(() => {
        const {doc,id} = (window as any).__zoomShape
        return JSON.stringify(doc.model.getProps(id))
      })
      const expected = mode === 'adjustment' ? {x: 280, y: 250} : mode === 'control' ? {x: 500, y: 200} : {x: 320, y: 300}
      const end = await targetPoint(page, editorMode, expected.x, expected.y)
      const start = (await handle.boundingBox())!
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x, end.y, {steps: 5})
      const delivered = await deliveredTarget(page, editorMode)
      await expect.poll(() => handle.evaluate((el, end) => {
        const r = el.getBoundingClientRect()
        return Math.hypot(r.x + r.width / 2 - end.x, r.y + r.height / 2 - end.y)
      }, delivered.screen)).toBeLessThan(.5)
      if (grouped) await page.screenshot({path: `/tmp/blockcraft-shape-${mode}-zoom-grouped-${test.info().project.name}.png`})
      await page.mouse.up()
      const local = await editor.evaluate((el, control) => {
        const handles = (window as any).ng.getComponent(el).handles
        return control ? handles.find((handle: any) => handle.control) : handles[0]
      }, mode === 'control')
      const committed = await deliveredTarget(page, editorMode)
      expect(Math.abs(local.x - committed.local.x)).toBeLessThan(.25)
      expect(Math.abs(local.y - committed.local.y)).toBeLessThan(.25)
      await page.evaluate(() => (window as any).__zoomShape.doc.crud.undoManager.undo())
      await expect.poll(() => page.evaluate(() => {
        const {doc,id} = (window as any).__zoomShape
        return JSON.stringify(doc.model.getProps(id))
      })).toBe(original)
    })
  }
}

for (const mode of ['adjustment', 'geometry'] as const) {
  test(`${mode} live zoom and scrolling retain cursor tracking, cancellation and Undo`, async ({page}) => {
    const id = await setup(page, mode, .75, 37)
    const editor = page.locator(`[data-block-id="${id}"] shape-${mode}-editor`)
    const handle = editor.locator(`[data-${mode}-handle-id]`).first()
    const path = page.locator(`[data-block-id="${id}"] [data-bc-shape-render-path]`).first()
    const originalPath = await path.getAttribute('d')
    const snapshot = () => page.evaluate(() => {
      const {doc, id} = (window as any).__zoomShape
      return JSON.stringify(doc.model.getProps(id))
    })
    const before = await snapshot()
    const start = (await handle.boundingBox())!
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(start.x + 16, start.y + 15, {steps: 3})
    await page.evaluate(() => {
      const {doc} = (window as any).__zoomShape
      doc.viewScale.setScale(1.5)
      doc.scrollContainer.scrollTop = 40
    })
    const expected = mode === 'adjustment' ? {x: 280, y: 250} : {x: 320, y: 300}
    const end = await targetPoint(page, mode, expected.x, expected.y)
    await page.mouse.move(end.x, end.y, {steps: 4})
    const delivered = await deliveredTarget(page, mode)
    await expect.poll(() => handle.evaluate((el, p) => {
      const r = el.getBoundingClientRect()
      return Math.hypot(r.x + r.width / 2 - p.x, r.y + r.height / 2 - p.y)
    }, delivered.screen)).toBeLessThan(.5)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(path).toHaveAttribute('d', originalPath!)
    expect(await snapshot()).toBe(before)
    expect(await page.evaluate(() => (window as any).__zoomShape.doc.crud.undoManager.isCanUndo())).toBe(false)
    const again = (await handle.boundingBox())!
    await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, {steps: 4})
    await page.mouse.up()
    await expect(path).not.toHaveAttribute('d', originalPath!)
    await page.evaluate(() => (window as any).__zoomShape.doc.crud.undoManager.undo())
    await expect(path).toHaveAttribute('d', originalPath!)
    expect(await snapshot()).toBe(before)
  })
}
