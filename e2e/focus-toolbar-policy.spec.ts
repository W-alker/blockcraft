import {expect, test, type Page} from '@playwright/test'
import fs from 'node:fs'

const videoClip = Array.from(fs.readFileSync('e2e/fixtures/video-poster.mp4'))

const undo = (page: Page) => page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.crud.undoManager.undo())
const setOverrides = (page: Page, overrides: Record<string, unknown>) => page.evaluate(
  next => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.interaction.setOverrides(next),
  overrides,
)
const rootOrder = (page: Page) => page.evaluate(() => {
  const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
  return doc.model.getChildrenIds(doc.rootId) as string[]
})
const dragPoints = async (page: Page, from: [number, number], to: [number, number], steps = 6, nudge?: [number, number]) => {
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  if (nudge) await page.mouse.move(from[0] + nudge[0], from[1] + nudge[1], {steps: 3})
  await page.mouse.move(to[0], to[1], {steps})
  await page.mouse.up()
}
const hoverHandleFor = async (page: Page, blockId: string) => {
  await page.locator(`[data-block-id="${blockId}"]`).hover({position: {x: 10, y: 10}})
  await expect.poll(() => page.locator('bc-drag-handle').evaluate(el => (window as any).ng.getComponent(el)?.activeBlock?.id ?? null)).toBe(blockId)
  const handleBtn = page.locator('bc-drag-handle .btn')
  await expect(handleBtn).toBeVisible()
  await handleBtn.hover()
  return (await handleBtn.boundingBox())!
}

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
}
const toolbars = 'bc-object-format-toolbar, bc-object-group-toolbar, bc-image-toolbar, callout-block-toolbar, render-unit-toolbar, bc-inline-object-toolbar, bc-inline-image-toolbar, bc-material-toolbar, .float-text-toolbar, .text-marker-toolbar'

for (const [flavour, selector] of [
  ['text-box', 'bc-object-format-toolbar'], ['word-art', 'bc-object-format-toolbar'],
  ['callout', 'callout-block-toolbar'],
  ['render-unit', 'render-unit-toolbar'], ['sticker', 'bc-inline-object-toolbar'], ['date-card', 'bc-material-toolbar'],
]) {
  test(`focus closes and prevents ${flavour} toolbar; mixed restores it`, async ({page}) => {
    await setup(page)
    const id = await page.evaluate(async flavour => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const params: Record<string, any[]> = {
        'text-box': ['文本框正文', {width: 300, height: 140}], 'word-art': ['艺术字正文'],
        callout: [], 'render-unit': [], sticker: ['sunburst'], 'date-card': [],
      }
      const block = doc.schemas.createSnapshot(flavour, params[flavour])
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [block])
      await doc.navigateToBlock(block.id)
      const target = doc.getBlockById(block.id)
      if (flavour === 'callout') doc.selection.setCursorAt(doc.getBlockById(target.childrenIds[0]), 0)
      else doc.selection.selectBlock(target)
      return block.id
    }, flavour)
    const toolbar = page.locator(selector)
    await expect(toolbar).toBeVisible()
    await page.getByRole('button', {name: '专注内容', exact: true}).click()
    await expect(page.locator(toolbars)).toHaveCount(0)
    const block = page.locator(`[data-block-id="${id}"]`)
    if (flavour === 'callout') await block.locator('.edit-container').first().click()
    else await block.click({position: {x: 20, y: 20}})
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const target = doc.getBlockById(id)
      if (target.flavour === 'callout') doc.selection.setCursorAt(doc.getBlockById(target.childrenIds[0]), 0)
      else doc.selection.selectBlock(target)
    }, id)
    // Cover the image/region/material timers and text toolbar debounce.
    await page.waitForTimeout(450)
    await expect(page.locator(toolbars)).toHaveCount(0)
    await page.getByRole('button', {name: '图文混排', exact: true}).click()
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const target = doc.getBlockById(id)
      if (target.flavour === 'callout') doc.selection.setCursorAt(doc.getBlockById(target.childrenIds[0]), 0)
      else doc.selection.selectBlock(target)
    }, id)
    await expect(toolbar).toBeVisible()
  })
}

test('focus keeps typing and formatting shortcuts while disabling floating text UI', async ({page}) => {
  await setup(page)
  const id = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const p = doc.schemas.createSnapshot('paragraph', ['专注编辑正文'])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [p])
    await doc.navigateToBlock(p.id)
    return p.id
  })
  const text = page.locator(`[data-block-id="${id}"] .edit-container`)
  await text.click()
  await text.evaluate(element => {
    const block = (window as any).ng.getComponent(element.closest('[data-block-id]'))
    block.setInlineRange(0, 3)
  })
  await expect(page.locator('.float-text-toolbar')).toBeVisible()
  await page.getByRole('button', {name: '专注内容', exact: true}).click()
  await expect(page.locator('.float-text-toolbar')).toHaveCount(0)
  await text.click()
  await text.evaluate(element => {
    const block = (window as any).ng.getComponent(element.closest('[data-block-id]'))
    block.setInlineRange(0, 3)
  })
  await page.waitForTimeout(450)
  await expect(page.locator('.float-text-toolbar')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+b')
  expect(await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    return doc.getBlockById(id).textDeltas().some((delta: any) => delta.attributes?.['a:bold'])
  }, id)).toBe(true)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('FOCUS')
  await expect(text).toContainText('FOCUS')
})

test('focus also suppresses inline sticker controls while preserving Embed selection', async ({page}) => {
  await setup(page)
  await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const snapshot = doc.schemas.createSnapshot('sticker', ['sunburst'])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
    await doc.navigateToBlock(snapshot.id)
    if (!doc.placement.setObjectLayout(doc.getBlockById(snapshot.id), 'inline')) throw new Error('Inline conversion failed')
  })
  const inline = page.locator('.bc-inline-object-shell[data-bc-inline-object="sticker"]')
  await inline.click()
  const toolbar = page.locator('bc-inline-object-toolbar')
  await expect(toolbar).toBeVisible()
  await page.getByRole('button', {name: '专注内容', exact: true}).click()
  await expect(toolbar).toHaveCount(0)
  await inline.click()
  await page.waitForTimeout(450)
  await expect(page.locator(toolbars)).toHaveCount(0)
  const range = await inline.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const selection = doc.selection.value
    return {start: selection.start.offset, end: selection.end.offset, same: selection.isInSameBlock}
  })
  expect(range.same).toBe(true)
  expect(range.end - range.start).toBe(1)
  await page.getByRole('button', {name: '图文混排', exact: true}).click()
  await inline.click()
  await expect(toolbar).toBeVisible()
})

test('focus toolbar switches remain configurable and cancel pending opens', async ({page}) => {
  await setup(page)
  await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const snapshot = doc.schemas.createSnapshot('render-unit', [])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot])
    await doc.navigateToBlock(snapshot.id)
    doc.selection.selectBlock(doc.getBlockById(snapshot.id))
    // Switch before the region's delayed toolbar can open.
    doc.interaction.configure({preset: 'immersive'})
  })
  await page.waitForTimeout(450)
  await expect(page.locator('render-unit-toolbar')).toHaveCount(0)
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {regionToolbar: {enabled: true}}})
  })
  await expect(page.locator('render-unit-toolbar')).toBeVisible()
  const policy = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    return {mode: doc.interaction.value, text: doc.interaction.policy.plugins.textToolbar.enabled}
  })
  expect(policy).toEqual({mode: 'immersive', text: false})
  await page.getByRole('button', {name: '专注内容', exact: true}).click()
  await expect(page.locator('render-unit-toolbar')).toHaveCount(0)
})

test('focus preserves flow and inline image resize, drag and toolbar while keeping floating and grouped images protected', async ({page}) => {
  test.setTimeout(60_000)
  await setup(page)
  const ids = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#2d7f8b"/></svg>')
    const flowImage = doc.schemas.createSnapshot('image', [{src: svg, wr: 35, ar: 2}])
    const targetParagraph = doc.schemas.createSnapshot('paragraph', ['排序目标段落，用于验证流式图片在专注模式下仍可拖拽排序。'])
    const wrapParagraph = doc.schemas.createSnapshot('paragraph', [[
      {insert: '前文'},
      {insert: {image: svg}, attributes: {width: 120, height: 60, wrap: true, side: 'right', x: 0, gap: 12}},
      {insert: '同段环绕正文用于验证专注模式下行内环绕图片仍可缩放和拖拽。'.repeat(3)},
    ]])
    const floatingImage = doc.schemas.createSnapshot('image', [{src: svg, wr: 30, ar: 2}])
    const groupedImage = doc.schemas.createSnapshot('image', [{src: svg, wr: 25, ar: 2, position: '20 20'}])
    const group = doc.schemas.createSnapshot('object-group', [{width: 360, height: 180}, [groupedImage]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [flowImage, targetParagraph, wrapParagraph, floatingImage, group])
    await doc.navigateToBlock(floatingImage.id)
    doc.placement.setMode(doc.getBlockById(floatingImage.id), 'absolute')
    doc.placement.updateAbsolute(floatingImage.id, {x: 420, y: 20})
    await doc.navigateToBlock(flowImage.id)
    doc.selection.blur()
    doc.crud.undoManager.clearHistory()
    return {
      flowImage: flowImage.id,
      targetParagraph: targetParagraph.id,
      wrapParagraph: wrapParagraph.id,
      floatingImage: floatingImage.id,
      groupedImage: groupedImage.id,
    }
  })

  await page.getByRole('button', {name: '专注内容', exact: true}).click()
  const root = page.locator('[data-blockcraft-root="true"]')
  await expect(root).toHaveAttribute('data-bc-interaction-layout-controls', 'false')
  await expect(root).toHaveAttribute('data-bc-interaction-move-existing-blocks', 'false')
  await expect(root).toHaveAttribute('data-bc-interaction-flow-media-controls', 'true')

  // 1. Flow image: hover stays quiet; click shows handles & toolbar; resize & body drag work with Undo
  const flowBlock = page.locator(`[data-block-id="${ids.flowImage}"]`)
  const flowSurface = flowBlock.locator('.img-wrapper')
  await flowSurface.hover()
  await expect(flowBlock.locator('shape-resizer')).toBeHidden()
  await flowSurface.click()
  await expect(flowBlock.locator('.shape-resizer__handle:visible')).toHaveCount(8)
  await expect(page.locator('bc-image-toolbar')).toBeVisible()

  const widthBefore = (await flowSurface.boundingBox())!.width
  const east = (await flowBlock.locator('[data-handle="east"]').boundingBox())!
  await dragPoints(page, [east.x + east.width / 2, east.y + east.height / 2], [east.x + east.width / 2 + 40, east.y + east.height / 2])
  await expect.poll(async () => (await flowSurface.boundingBox())!.width).toBeGreaterThan(widthBefore + 20)
  await undo(page)
  await expect.poll(async () => Math.abs((await flowSurface.boundingBox())!.width - widthBefore)).toBeLessThan(2)

  const orderBefore = await rootOrder(page)
  const targetParaLoc = page.locator(`[data-block-id="${ids.targetParagraph}"]`)
  const flowBox = (await flowSurface.boundingBox())!
  const targetBox = (await targetParaLoc.boundingBox())!
  await dragPoints(
    page,
    [flowBox.x + flowBox.width / 2, flowBox.y + flowBox.height / 2],
    [targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height - 2],
    8,
    [10, 10],
  )
  await expect.poll(async () => {
    const idsNow = await rootOrder(page)
    return idsNow.indexOf(ids.flowImage) > idsNow.indexOf(ids.targetParagraph)
  }).toBe(true)
  await undo(page)
  await expect.poll(() => rootOrder(page)).toEqual(orderBefore)

  // 2. Inline wrap image: resizer, toolbar, resize and wrap drag work in focus; disabling imageToolbar keeps resizer & resize
  const wrapPara = page.locator(`[data-block-id="${ids.wrapParagraph}"]`)
  const wrapFrame = wrapPara.locator('.bc-inline-image-frame')
  await wrapFrame.click({position: {x: 40, y: 20}})
  await expect(page.locator('bc-inline-image-toolbar')).toBeVisible()
  await expect(wrapFrame.locator('inline-image-resizer')).toHaveCount(1)

  const paraBox = (await wrapPara.boundingBox())!
  const wrapBefore = (await wrapFrame.boundingBox())!
  await page.mouse.move(wrapBefore.x + wrapBefore.width / 2, wrapBefore.y + wrapBefore.height / 2)
  await page.mouse.down()
  await page.mouse.move(paraBox.x + paraBox.width * 0.8, wrapBefore.y + wrapBefore.height / 2, {steps: 8})
  await expect(page.locator('[data-bc-inline-image-drag-proxy]')).toBeVisible()
  await page.mouse.up()
  await expect.poll(async () => (await wrapFrame.boundingBox())!.x).toBeGreaterThan(wrapBefore.x + 80)
  await undo(page)
  await expect.poll(async () => Math.abs((await wrapFrame.boundingBox())!.x - wrapBefore.x)).toBeLessThan(4)

  await setOverrides(page, {plugins: {imageToolbar: {enabled: false}}})
  await wrapFrame.click({position: {x: 40, y: 20}})
  await expect(page.locator('bc-inline-image-toolbar')).toHaveCount(0)
  await expect(wrapFrame.locator('inline-image-resizer')).toHaveCount(1)
  const wrapBox = (await wrapFrame.boundingBox())!
  await page.mouse.move(wrapBox.x + wrapBox.width / 2, wrapBox.y + wrapBox.height + 20)
  await wrapFrame.hover({position: {x: wrapBox.width / 2, y: 20}})
  await expect(wrapFrame.locator('inline-image-resizer')).toHaveClass(/visible/)
  const rightGrip = (await wrapFrame.locator('.inline-image-resizer__bar--right .inline-image-resizer__bar-inner').boundingBox())!
  const gripX = (Math.max(wrapBox.x, rightGrip.x) + Math.min(wrapBox.x + wrapBox.width, rightGrip.x + rightGrip.width)) / 2
  const gripY = (Math.max(wrapBox.y, rightGrip.y) + Math.min(wrapBox.y + wrapBox.height, rightGrip.y + rightGrip.height)) / 2
  await dragPoints(page, [gripX, gripY], [gripX + 32, gripY])
  await expect.poll(async () => (await wrapFrame.boundingBox())!.width).toBeGreaterThan(wrapBox.width + 20)
  await undo(page)
  await setOverrides(page, {})

  // 2b. Left block-controller handle drags flow image in focus mode, while paragraph remains immovable
  const handleBox = await hoverHandleFor(page, ids.flowImage)
  const targetBox2 = (await targetParaLoc.boundingBox())!
  await dragPoints(
    page,
    [handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2],
    [targetBox2.x + targetBox2.width / 2, targetBox2.y + targetBox2.height - 2],
    8,
    [12, 12],
  )
  await expect.poll(async () => {
    const idsNow = await rootOrder(page)
    return idsNow.indexOf(ids.flowImage) > idsNow.indexOf(ids.targetParagraph)
  }).toBe(true)
  await undo(page)
  await expect.poll(() => rootOrder(page)).toEqual(orderBefore)

  const paraHandleBox = await hoverHandleFor(page, ids.targetParagraph)
  await page.mouse.move(paraHandleBox.x + paraHandleBox.width / 2, paraHandleBox.y + paraHandleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(paraHandleBox.x + 20, paraHandleBox.y + 80, {steps: 6})
  expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.dragController.state)).toBe('idle')
  await page.mouse.up()
  expect(await rootOrder(page)).toEqual(orderBefore)

  // 3. Absolute floating & grouped images stay quiet and immovable in focus mode
  const floatingBlock = page.locator(`[data-block-id="${ids.floatingImage}"]`)
  const floatingSurface = floatingBlock.locator('.img-wrapper')
  const floatingPosBefore = await page.evaluate(id => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.model.getProps(id).position, ids.floatingImage)
  await floatingSurface.click({position: {x: 30, y: 20}})
  await page.waitForTimeout(300)
  await expect(floatingBlock.locator('shape-resizer')).toBeHidden()
  await expect(page.locator('bc-image-toolbar')).toHaveCount(0)
  const floatBox = (await floatingSurface.boundingBox())!
  await dragPoints(
    page,
    [floatBox.x + floatBox.width / 2, floatBox.y + floatBox.height / 2],
    [floatBox.x + floatBox.width / 2 + 40, floatBox.y + floatBox.height / 2 + 25],
    5,
  )
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(id => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.model.getProps(id).position, ids.floatingImage)).toBe(floatingPosBefore)

  const groupedBlock = page.locator(`[data-block-id="${ids.groupedImage}"]`)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.selectBlock(doc.getBlockById(id))
  }, ids.groupedImage)
  await page.waitForTimeout(300)
  await expect(groupedBlock.locator('shape-resizer')).toBeHidden()
  await expect(page.locator('bc-image-toolbar')).toHaveCount(0)

  // 4. Explicit flowMediaControls: false disables flow & inline image resizers
  await setOverrides(page, {native: {flowMediaControls: false}})
  await flowSurface.click()
  await expect(flowBlock.locator('shape-resizer')).toBeHidden()
  await wrapFrame.click({position: {x: 40, y: 20}})
  await expect(wrapFrame.locator('inline-image-resizer')).toHaveCount(0)
})

test('focus preserves flow video and embed resize, left-handle drag and embed toolbar while respecting flowMediaControls', async ({page}) => {
  test.setTimeout(60_000)
  await page.route('https://focus-embed.test/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<meta charset="utf-8"><p>focus embed</p>',
  }))
  await setup(page)
  const ids = await page.evaluate(async clip => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const videoUrl = URL.createObjectURL(new Blob([new Uint8Array(clip)], {type: 'video/mp4'}))
    const video = doc.schemas.createSnapshot('video', [{url: videoUrl, sourceType: 'link', type: 'video/mp4', wr: 40, ar: 2}])
    const targetParagraph = doc.schemas.createSnapshot('paragraph', ['排序目标段落，用于验证视频和嵌入在专注模式下仍可拖拽排序。'])
    const embed = doc.schemas.createSnapshot('embed', ['https://focus-embed.test/page'])
    Object.assign(embed.props, {wr: 40, ar: 2})
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [video, targetParagraph, embed])
    await doc.navigateToBlock(video.id)
    doc.selection.blur()
    doc.crud.undoManager.clearHistory()
    return {video: video.id, targetParagraph: targetParagraph.id, embed: embed.id}
  }, videoClip)

  await page.getByRole('button', {name: '专注内容', exact: true}).click()
  const targetParaLoc = page.locator(`[data-block-id="${ids.targetParagraph}"]`)
  const orderBefore = await rootOrder(page)

  // 1. Flow video: hover quiet, click shows 8 grips, resize + Undo, left-handle drag + Undo
  const videoBlock = page.locator(`[data-block-id="${ids.video}"]`)
  const videoSurface = videoBlock.locator('.video-block__wrapper')
  await videoSurface.hover({position: {x: 20, y: 20}})
  await expect(videoBlock.locator('shape-resizer')).toBeHidden()
  await videoSurface.click({position: {x: 20, y: 20}})
  await expect(videoBlock.locator('.shape-resizer__handle:visible')).toHaveCount(8)

  const videoWidthBefore = (await videoSurface.boundingBox())!.width
  const videoEast = (await videoBlock.locator('[data-handle="east"]').boundingBox())!
  await dragPoints(page, [videoEast.x + videoEast.width / 2, videoEast.y + videoEast.height / 2], [videoEast.x + videoEast.width / 2 + 40, videoEast.y + videoEast.height / 2])
  await expect.poll(async () => (await videoSurface.boundingBox())!.width).toBeGreaterThan(videoWidthBefore + 20)
  await undo(page)
  await expect.poll(async () => Math.abs((await videoSurface.boundingBox())!.width - videoWidthBefore)).toBeLessThan(2)

  const videoHandle = await hoverHandleFor(page, ids.video)
  const paraBox1 = (await targetParaLoc.boundingBox())!
  await dragPoints(
    page,
    [videoHandle.x + videoHandle.width / 2, videoHandle.y + videoHandle.height / 2],
    [paraBox1.x + paraBox1.width / 2, paraBox1.y + paraBox1.height - 2],
    8,
    [12, 12],
  )
  await expect.poll(async () => {
    const idsNow = await rootOrder(page)
    return idsNow.indexOf(ids.video) > idsNow.indexOf(ids.targetParagraph)
  }).toBe(true)
  await undo(page)
  await expect.poll(() => rootOrder(page)).toEqual(orderBefore)

  // 2. Flow embed: hover quiet, click shows 8 grips + toolbar, resize + Undo, left-handle drag + Undo
  const embedBlock = page.locator(`[data-block-id="${ids.embed}"]`)
  const embedSurface = embedBlock.locator('embed-frame-card')
  await embedSurface.hover({position: {x: 20, y: 20}})
  await expect(embedBlock.locator('shape-resizer')).toBeHidden()
  await embedSurface.click({position: {x: 20, y: 20}})
  await expect(embedBlock.locator('.shape-resizer__handle:visible')).toHaveCount(8)
  await expect(embedSurface).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.iframe-toolbar')).toBeVisible()

  const embedWidthBefore = (await embedSurface.boundingBox())!.width
  const embedEast = (await embedBlock.locator('[data-handle="east"]').boundingBox())!
  await dragPoints(page, [embedEast.x + embedEast.width / 2, embedEast.y + embedEast.height / 2], [embedEast.x + embedEast.width / 2 + 40, embedEast.y + embedEast.height / 2])
  await expect.poll(async () => (await embedSurface.boundingBox())!.width).toBeGreaterThan(embedWidthBefore + 20)
  await undo(page)
  await expect.poll(async () => Math.abs((await embedSurface.boundingBox())!.width - embedWidthBefore)).toBeLessThan(2)

  const embedHandle = await hoverHandleFor(page, ids.embed)
  const paraBox2 = (await targetParaLoc.boundingBox())!
  await dragPoints(
    page,
    [embedHandle.x + embedHandle.width / 2, embedHandle.y + embedHandle.height / 2],
    [paraBox2.x + paraBox2.width / 2, paraBox2.y + 2],
    8,
    [12, -12],
  )
  await expect.poll(async () => {
    const idsNow = await rootOrder(page)
    return idsNow.indexOf(ids.embed) < idsNow.indexOf(ids.targetParagraph)
  }).toBe(true)
  await undo(page)
  await expect.poll(() => rootOrder(page)).toEqual(orderBefore)

  // 3. Explicit flowMediaControls=false and embedToolbar.enabled=false disable handles, drag, and toolbar
  await setOverrides(page, {native: {flowMediaControls: false}, plugins: {embedToolbar: {enabled: false}}})
  await expect(page.locator('.iframe-toolbar')).toHaveCount(0)
  await videoSurface.click({position: {x: 20, y: 20}})
  await expect(videoBlock.locator('shape-resizer')).toBeHidden()
  await embedSurface.click({position: {x: 20, y: 20}})
  await expect(embedBlock.locator('shape-resizer')).toBeHidden()
  await expect(embedSurface).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')

  const blockedHandle = await hoverHandleFor(page, ids.embed)
  await page.mouse.move(blockedHandle.x + blockedHandle.width / 2, blockedHandle.y + blockedHandle.height / 2)
  await page.mouse.down()
  await page.mouse.move(blockedHandle.x + 20, blockedHandle.y - 80, {steps: 6})
  expect(await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.dragController.state)).toBe('idle')
  await page.mouse.up()
  expect(await rootOrder(page)).toEqual(orderBefore)
})
