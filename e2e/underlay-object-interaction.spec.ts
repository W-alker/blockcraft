import {expect, test, type Page} from '@playwright/test'
import {stubExternalFrameDocuments} from './helpers/external-frames'

test.use({viewport: {width: 1600, height: 1000}})

async function setup(page: Page, flavour = 'image', rotation = 0, scale = 1) {
  await page.routeWebSocket('**', socket => socket.close())
  await stubExternalFrameDocuments(page)
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(async ({flavour, rotation, scale}) => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const canvas = document.createElement('canvas')
    canvas.width = 280
    canvas.height = 160
    const context = canvas.getContext('2d')!
    context.fillStyle = '#4488cc'
    context.fillRect(0, 0, 280, 160)
    const snapshot = doc.schemas.createSnapshot(flavour, flavour === 'image'
      ? [{src: canvas.toDataURL(), wr: 280 / doc.objectSizing.rootContentWidth * 100, ar: 280 / 160}]
      : flavour === 'shape' ? ['rectangle'] : ['文字下方对象'])
    if (flavour !== 'image') snapshot.props = {...snapshot.props, width: 280, height: 160}
    snapshot.props.rotation = rotation
    const id = doc.placement.insertAbsoluteSnapshot(snapshot, {anchorRect: null, layer: 'under'})
    doc.crud.updateBlockProps(id, {position: '80 100'})
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{insert: '正文仍可编辑。'.repeat(350)}]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
    doc.viewScale.setScale(scale)
    await doc.navigateToBlock(id)
    doc.selection.blur()
    doc.crud.undoManager.clearHistory()
    return {id: id as string, paragraphId: paragraph.id as string}
  }, {flavour, rotation, scale})
}

async function state(page: Page, id: string) {
  return page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    return {...doc.placement.getState(id), props: {...doc.model.getProps(id)}}
  }, id)
}

// 建立已有模型选区，单独验证其抓手；这不是新增的用户选择入口。
async function selectObject(page: Page, id: string) {
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.selectBlock(id)
  }, id)
  await expect(page.locator(`[data-block-id="${id}"]`)).toHaveClass(/selected/)
}

test('a covered image edge keeps the prose gesture without picking or moving the image', async ({page}) => {
  const {id, paragraphId} = await setup(page)
  const object = page.locator(`[data-block-id="${id}"]`)
  const rect = (await object.boundingBox())!
  const before = await state(page, id)
  const x = rect.x + 1, y = rect.y + rect.height / 3
  expect(await page.evaluate(({x,y}) => document.elementFromPoint(x,y)?.closest('[data-block-id]')?.getAttribute('data-block-id'),{x,y})).toBe(paragraphId)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 30, {steps: 6})
  await page.mouse.up()
  expect(await state(page, id)).toEqual(before)
  await expect(object).not.toHaveClass(/selected/)
  await expect(page.locator('[data-bc-underlay-chrome]')).toHaveCount(0)
  const prose = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    return {id:doc.selection.value?.firstBlockId, text:document.getSelection()?.toString() ?? ''}
  })
  expect(prose.id).toBe(paragraphId)
  expect(prose.text.length).toBeGreaterThan(0)
})

for (const flavour of ['image', 'shape', 'text-box', 'word-art']) {
  test(`${flavour}: frame owns its metrics before, during and after portalling`, async ({page}) => {
    const {id} = await setup(page, flavour)
    // Establish the themed frame in its original block ancestry, then portal it.
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.placement.setLayer(id, 'over')
    }, id)
    await selectObject(page, id)
    const originalFrame = page.locator(`[data-block-id="${id}"] .shape-resizer__frame`)
    await expect(originalFrame).toHaveCSS('outline-width', '1px')
    const metrics = await originalFrame.evaluate(frame => ({
      width: getComputedStyle(frame).outlineWidth,
      offset: getComputedStyle(frame).outlineOffset,
      handleTop: getComputedStyle(frame.querySelector('[data-handle="north-east"]')!).top,
      handleRight: getComputedStyle(frame.querySelector('[data-handle="north-east"]')!).right,
    }))
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.placement.setLayer(id, 'under')
    }, id)
    const liftedFrame = page.locator(`[data-bc-underlay-chrome="${id}"] .shape-resizer__frame`)
    await expect(liftedFrame).toHaveCSS('outline-width', metrics.width)
    await expect(liftedFrame).toHaveCSS('outline-offset', metrics.offset)
    await expect(liftedFrame.locator('[data-handle="north-east"]')).toHaveCSS('top', metrics.handleTop)
    await expect(liftedFrame.locator('[data-handle="north-east"]')).toHaveCSS('right', metrics.handleRight)
    // No copied computed styles: the same component styles work without ancestors.
    expect(await liftedFrame.evaluate(frame => ({
      width: (frame as HTMLElement).style.outlineWidth,
      offset: (frame as HTMLElement).style.outlineOffset,
      handleTop: (frame.querySelector('[data-handle="north-east"]') as HTMLElement).style.top,
    }))).toEqual({width: '', offset: '', handleTop: ''})
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.placement.setLayer(id, 'over')
    }, id)
    await expect(page.locator(`[data-bc-underlay-chrome="${id}"]`)).toHaveCount(0)
    await expect(originalFrame).toHaveCSS('outline-width', metrics.width)
    await expect(originalFrame).toHaveCSS('outline-offset', metrics.offset)
    expect(await originalFrame.evaluate(frame => ({
      width: (frame as HTMLElement).style.outlineWidth,
      offset: (frame as HTMLElement).style.outlineOffset,
      handleTop: (frame.querySelector('[data-handle="north-east"]') as HTMLElement).style.top,
    }))).toEqual({width: '', offset: '', handleTop: ''})
  })

  test(`${flavour}: selected underlay handles are reachable above text without raising the object`, async ({page}) => {
    const {id, paragraphId} = await setup(page, flavour)
    await selectObject(page, id)
    const handle = page.locator(`[data-bc-underlay-chrome="${id}"] [data-handle="south-east"]`)
    await expect(handle).toBeVisible()
    if (flavour === 'image') {
      await expect(page.locator(`[data-block-id="${id}"] .img-wrapper`)).toHaveCSS('outline-style', 'none')
    }
    expect(await handle.evaluate(button => {
      const rect = button.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button
    })).toBe(true)
    const before = await state(page, id)
    await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.crud.undoManager.clearHistory())
    const rect = (await handle.boundingBox())!
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width / 2 + 40, rect.y + rect.height / 2 + 24, {steps: 8})
    await page.mouse.up()
    await expect.poll(async () => (await state(page, id)).props).not.toEqual(before.props)
    expect((await state(page, id)).layer).toBe('under')
    const object = page.locator(`[data-block-id="${id}"]`)
    expect(await object.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        ?.closest('[data-block-id]')?.getAttribute('data-block-id')
    })).toBe(paragraphId)
    // WordArt's existing instance transaction origin is not tracked by Undo;
    // the same failure was verified with its ordinary foreground controls.
    if (flavour !== 'word-art') {
      await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.crud.undoManager.undo())
      await expect.poll(() => state(page, id)).toEqual(before)
    }
    await page.locator(`[data-block-id="${paragraphId}"]`).click({position: {x: 160, y: 120}})
    await expect(page.locator('[data-bc-underlay-chrome]')).toHaveCount(0)
    await page.keyboard.type('正文输入')
    await expect(page.locator(`[data-block-id="${paragraphId}"]`)).toContainText('正文输入')
  })
}

for (const scale of [0.75, 1.5]) {
  test(`rotated underlay controls follow scale ${scale}, scrolling and rotation`, async ({page}) => {
    const {id} = await setup(page, 'image', 30, scale)
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.selection.selectBlock(id)
    }, id)
    const chrome = page.locator(`[data-bc-underlay-chrome="${id}"]`)
    const handles = chrome.locator('[data-handle]')
    await expect(handles).toHaveCount(8)
    for (const handle of await handles.all()) {
      expect(await handle.evaluate(button => {
        const r = button.getBoundingClientRect()
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button
      })).toBe(true)
    }
    const aligned = () => page.evaluate(id => {
      const surface = document.querySelector(`[data-block-id="${id}"] .img-wrapper`)!.getBoundingClientRect()
      const frame = document.querySelector(`[data-bc-underlay-chrome="${id}"] .shape-resizer__frame`)!.getBoundingClientRect()
      return Math.max(Math.abs(surface.x - frame.x), Math.abs(surface.y - frame.y),
        Math.abs(surface.width - frame.width), Math.abs(surface.height - frame.height))
    }, id)
    await expect.poll(aligned).toBeLessThan(1)
    await page.evaluate(() => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.scrollContainer.scrollTop += 40
    })
    await expect.poll(aligned).toBeLessThan(1)
    const r = (await page.locator(`[data-block-id="${id}"] .img-wrapper`).boundingBox())!
    const knob = (await chrome.locator('.shape-resizer__rotate').boundingBox())!
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2
    const x = knob.x + knob.width / 2, y = knob.y + knob.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.keyboard.down('Shift')
    await page.mouse.move(cx - (y - cy), cy + (x - cx), {steps: 12})
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await expect.poll(async () => (await state(page, id)).props.rotation).toBe(120)
    await expect.poll(aligned).toBeLessThan(1)
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.placement.setLayer(id, 'over')
    }, id)
    await expect(chrome).toHaveCount(0)
    const surface = page.locator(`[data-block-id="${id}"] .img-wrapper`)
    await expect(surface).not.toHaveAttribute('data-bc-underlay-chrome-source')
    await expect(surface.locator('shape-resizer')).toHaveCount(1)
    await expect(surface).toHaveCSS('outline-style', 'none')
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.placement.setObjectLayout(id, 'top-bottom')
      doc.selection.selectBlock(id)
    }, id)
    await expect(surface.locator('shape-resizer')).toHaveCount(1)
    await expect(surface).toHaveCSS('outline-style', 'none')
  })
}

test('underlay controls close on readonly and document destruction', async ({page}) => {
  const {id} = await setup(page)
  await selectObject(page, id)
  await expect(page.locator(`[data-bc-underlay-chrome="${id}"]`)).toHaveCount(1)
  const before = await state(page, id)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.toggleReadonly(true)
  })
  await expect(page.locator('[data-bc-underlay-chrome]')).toHaveCount(0)
  const surface = page.locator(`[data-block-id="${id}"] .img-wrapper`)
  await expect(surface).not.toHaveAttribute('data-bc-underlay-chrome-source')
  expect(await state(page, id)).toEqual(before)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.toggleReadonly(false)
    doc.selection.selectBlock(id)
  }, id)
  await expect(page.locator(`[data-bc-underlay-chrome="${id}"]`)).toHaveCount(1)
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.destroy())
  await expect(page.locator('[data-bc-underlay-chrome]')).toHaveCount(0)
})

for (const gesture of ['resize', 'rotate'] as const) {
  test(`an iframe taking focus cancels an active underlay ${gesture} without committing`, async ({page}) => {
    const {id} = await setup(page)
    await selectObject(page, id)
    await page.evaluate(() => {
      const frame = document.createElement('iframe')
      frame.id = 'gesture-blur-frame'
      frame.srcdoc = '<button>Focus target</button>'
      frame.style.cssText = 'position:fixed;bottom:0;left:0;width:100px;height:40px'
      document.body.append(frame)
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.root.hostElement.focus()
      ;(window as any).__gestureBlur = false
      window.addEventListener('blur', event => {
        // Firefox blurs the editor element without a separate Window blur on iframe focus.
        if (event.target === window || event.target === doc.root.hostElement) {
          (window as any).__gestureBlur = true
        }
      }, true)
    })
    const focusTarget = page.frameLocator('#gesture-blur-frame').getByRole('button', {name: 'Focus target'})
    await expect(focusTarget).toBeVisible()
    const before = await state(page, id)
    const surface = page.locator(`[data-block-id="${id}"] .img-wrapper`)
    const styles = await surface.evaluate(el => ({width: (el as HTMLElement).style.width, transform: (el as HTMLElement).style.transform}))
    const control = page.locator(`[data-bc-underlay-chrome="${id}"] ${gesture === 'resize' ? '[data-handle="south-east"]' : '.shape-resizer__rotate'}`)
    await control.hover()
    const rect = (await control.boundingBox())!
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 45, y + 30, {steps: 6})
    const property = gesture === 'resize' ? 'width' : 'transform'
    await expect.poll(() => surface.evaluate((el, key) => (el as HTMLElement).style[key], property)).not.toBe(styles[property])
    await focusTarget.focus()
    await expect(focusTarget).toBeFocused()
    await expect.poll(() => page.evaluate(() => (window as any).__gestureBlur)).toBe(true)
    await expect.poll(() => surface.evaluate((el, key) => (el as HTMLElement).style[key], property)).toBe(styles[property])
    await page.mouse.up()
    expect(await state(page, id)).toEqual(before)
  })
}

test('a selected image inside an underlay group keeps its original resize and group undo', async ({page}) => {
  const {id} = await setup(page)
  const groupId = await page.evaluate(async id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const sibling = doc.schemas.createSnapshot('shape', ['rectangle'])
    sibling.props = {...sibling.props, width: 100, height: 60}
    const siblingId = doc.placement.insertAbsoluteSnapshot(sibling, {anchorRect: null, layer: 'under'})
    doc.crud.updateBlockProps(siblingId, {position: '450 100'})
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const groupId = doc.placement.group([id, siblingId])
    if (!groupId) throw new Error('Failed to group underlay objects')
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    doc.selection.selectBlock(id)
    doc.crud.undoManager.clearHistory()
    return groupId as string
  }, id)
  const handle = page.locator(`[data-bc-underlay-chrome="${id}"] [data-handle="south-east"]`)
  await expect(handle).toBeVisible()
  await expect(page.locator(`[data-block-id="${id}"] .img-wrapper`)).toHaveCSS('outline-style', 'none')
  const before = await state(page, id)
  const groupBefore = await state(page, groupId)
  // Wait for the portalled handle to settle and be hit-testable before using its coordinates.
  await handle.hover()
  const r = (await handle.boundingBox())!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width / 2 + 40, r.y + r.height / 2 + 24, {steps: 8})
  await page.mouse.up()
  await expect.poll(async () => (await state(page, id)).props).not.toEqual(before.props)
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.crud.undoManager.undo())
  await expect.poll(() => state(page, id)).toEqual(before)
  await expect.poll(() => state(page, groupId)).toEqual(groupBefore)
  await selectObject(page, groupId)
  // The group's own frame stays in its host; only the selected member was portalled.
  const groupFrame = page.locator(`[data-block-id="${groupId}"] > shape-resizer > .shape-resizer__frame`)
  await expect(groupFrame).toHaveCSS('outline-width', '1px')
  await expect(groupFrame).toHaveCSS('outline-offset', '4px')
  await expect(page.locator(`[data-block-id="${groupId}"]`)).toHaveCSS('outline-style', 'none')
})

test('a selected underlay text box moves from its lifted border', async ({page}) => {
  const {id} = await setup(page, 'text-box')
  await selectObject(page, id)
  const edge = page.locator(`[data-bc-underlay-chrome="${id}"] [data-move-edge="north"]`)
  await expect(edge).toBeVisible()
  const before = await state(page, id)
  const r = (await edge.boundingBox())!
  const x = r.x + r.width / 4, y = r.y + r.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 30, {steps: 6})
  await page.mouse.up()
  await expect.poll(async () => (await state(page, id)).x).toBe(before.x + 40)
  await expect.poll(async () => (await state(page, id)).y).toBe(before.y + 30)
  expect((await state(page, id)).props.width).toBe(before.props.width)
  expect((await state(page, id)).props.height).toBe(before.props.height)
})

test('a rotated underlay image is not recovered through covering text', async ({page}) => {
  const {id, paragraphId} = await setup(page, 'image', 30)
  const point = await page.locator(`[data-block-id="${id}"] .img-wrapper`).evaluate(surface => {
    const r = surface.getBoundingClientRect()
    const x = -surface.clientWidth / 4, y = -surface.clientHeight / 2 + 1
    const angle = Math.PI / 6
    return {x: r.x + r.width / 2 + x * Math.cos(angle) - y * Math.sin(angle),
      y: r.y + r.height / 2 + x * Math.sin(angle) + y * Math.cos(angle)}
  })
  expect(await page.evaluate(point => document.elementFromPoint(point.x,point.y)?.closest('[data-block-id]')?.getAttribute('data-block-id'),point)).toBe(paragraphId)
  await page.mouse.click(point.x, point.y)
  await expect(page.locator(`[data-block-id="${id}"]`)).not.toHaveClass(/selected/)
  await expect(page.locator(`[data-bc-underlay-chrome="${id}"] [data-handle]`)).toHaveCount(0)
})

test('underlay controls follow theme changes and remain absent from print', async ({page}) => {
  const {id} = await setup(page)
  await selectObject(page, id)
  const chrome = page.locator(`[data-bc-underlay-chrome="${id}"]`)
  await expect(chrome).toBeVisible()
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.toggleTheme('dark'))
  await expect.poll(() => page.evaluate(id => {
    const surface = document.querySelector(`[data-block-id="${id}"] .img-wrapper`)!
    const pane = document.querySelector(`[data-bc-underlay-chrome="${id}"]`)!
    return getComputedStyle(surface).getPropertyValue('--bc-bg-primary') ===
      getComputedStyle(pane).getPropertyValue('--bc-bg-primary')
  }, id)).toBe(true)
  await page.emulateMedia({media: 'print'})
  await expect(chrome).toBeHidden()
  await page.emulateMedia({media: 'screen'})
  await expect(chrome).toBeVisible()
})
