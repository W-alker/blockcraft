import {expect, test, type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'

test.use({viewport: {width: 1440, height: 1000}})

type MediaVariant = 'image' | 'video' | 'video-empty' | 'video-embed' | 'video-link' | 'audio'

async function setup(page: Page, align = 'left', scale = 1, parent = 'root', variant: MediaVariant = 'image') {
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/column-video.mp4', route => route.fulfill({
    contentType: 'video/mp4', body: readFileSync('e2e/fixtures/video-poster.mp4'),
  }))
  await page.route('https://www.youtube.com/embed/**', route => route.fulfill({contentType: 'text/html', body: '<button>播放器</button>'}))
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  await page.evaluate(({align, scale, parent, variant}) => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const paragraph = source.schemas.createSnapshot('paragraph', ['拖到图片旁边的段落'])
    const image = variant === 'image' ? source.schemas.createSnapshot('image', [{
      src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="steelblue"/></svg>'),
      wr: 30, ar: 2,
    }, undefined, undefined, '图片说明']) : variant === 'audio'
      ? source.schemas.createSnapshot('audio', [{url: '', sourceType: 'link'}])
      : source.schemas.createSnapshot('video', [{
      url: variant === 'video-empty' ? '' : variant === 'video-embed'
        ? 'https://www.youtube.com/watch?v=abcdefghijk' : variant === 'video-link'
          ? 'https://example.test/watch' : '/column-video.mp4',
      sourceType: 'link', wr: 30, ar: 2,
    }])
    if (variant === 'image') image.props.align = align
    const tail = source.schemas.createSnapshot('paragraph', ['尾部段落'])
    let target = image
    if (parent === 'column') {
      target = source.schemas.createSnapshot('columns', [2])
      target.children[0].children = [image]
    } else if (parent === 'callout') {
      target = source.schemas.createSnapshot('callout', [])
      target.children = [image]
    }
    const snapshot = source.schemas.createSnapshot('root', ['image-column-drop', [paragraph, target, tail]])
    const viewport = document.createElement('div')
    viewport.style.cssText = 'position:fixed;left:20px;top:80px;width:1050px;height:650px;overflow:auto;background:white;z-index:99999'
    const mount = document.createElement('div')
    mount.style.width = variant === 'audio' ? '800px' : '640px'
    viewport.appendChild(mount)
    document.body.appendChild(viewport)
    const doc = new source.constructor({
      ...source.config, yDoc: new source.yDoc.constructor(), docId: snapshot.id,
      plugins: [], scrollContainer: viewport, readonly: false, virtualization: {enabled: false},
    })
    doc.initBySnapshot(snapshot, mount)
    doc.root.hostElement.style.minHeight = '1000px'
    doc.viewScale.attach(mount)
    doc.viewScale.setScale(scale)
    doc.crud.undoManager.clearHistory()
    ;(window as any).mediaColumnDrop = {doc, viewport, paragraph: paragraph.id, image: image.id,
      caption: image.children[0]?.id, target: target.id, tail: tail.id}
    const handle = document.createElement('button')
    handle.dataset['mediaColumnDragHandle'] = ''
    handle.style.cssText = 'position:fixed;left:1150px;top:80px;width:40px;height:30px;z-index:999999'
    handle.addEventListener('pointerdown', event => {
      event.preventDefault()
      doc.dragController.startDrag(event, {kind: 'origin-block', blockId: paragraph.id})
    })
    document.body.appendChild(handle)
  }, {align, scale, parent, variant})
  await expect.poll(() => page.evaluate(() => {
    const {doc, image} = (window as any).mediaColumnDrop
    const host = doc.getBlockById(image).hostElement
    return (host.querySelector('.img-wrapper, .video-block__wrapper') ?? host).getBoundingClientRect().width
  })).toBeGreaterThan(50)
}

async function beginDrag(page: Page) {
  await page.locator('[data-media-column-drag-handle]').hover()
  await page.mouse.down()
}

async function mediaPoint(page: Page, side: 'left' | 'right' | 'before' | 'after') {
  return page.evaluate(side => {
    const {doc, image} = (window as any).mediaColumnDrop
    const block = doc.getBlockById(image)
    const row = block.hostElement.getBoundingClientRect()
    const frame = (block.hostElement.querySelector('.img-wrapper, .video-block__wrapper') ?? block.hostElement).getBoundingClientRect()
    const x = side === 'left' ? frame.left - 12 : side === 'right' ? frame.right + 12
      : frame.left + frame.width / 2
    return {x, y: side === 'before' ? frame.top + 2 : side === 'after' ? frame.bottom - 2
      : frame.top + frame.height / 2, distanceToRowEnd: row.right - x}
  }, side)
}

async function expectPreview(page: Page, side: string, imageFrame = true) {
  await expect.poll(() => page.evaluate(({side, imageFrame}) => {
    const {doc, image} = (window as any).mediaColumnDrop
    const ctrl = doc.dragController
    const line = ctrl._dropLine
    if (ctrl._prevBlock?.id !== image || ctrl._prevDragPosition !== side || !line
      || getComputedStyle(line).display === 'none') return 9999
    const block = doc.getBlockById(image)
    const r = (imageFrame ? block.hostElement.querySelector('.img-wrapper, .video-block__wrapper') ?? block.hostElement : block.hostElement).getBoundingClientRect()
    const l = line.getBoundingClientRect()
    const scale = doc.viewScale.geometryScale
    const vertical = side === 'left' || side === 'right'
    return Math.max(Math.abs(l.left - (side === 'left' ? r.left - scale : side === 'right' ? r.right + scale : r.left)),
      Math.abs(l.top - (side === 'before' ? r.top - scale : side === 'after' ? r.bottom + scale : r.top)),
      Math.abs(l.width - (vertical ? 2 * scale : r.width)),
      Math.abs(l.height - (vertical ? r.height : 2 * scale)))
  }, {side, imageFrame})).toBeLessThan(1)
}

for (const [align, scale, side] of [
  ['left', 1, 'right'], ['center', 1, 'right'], ['right', 1, 'left'],
  ['left', 0.5, 'right'], ['center', 1.5, 'right'],
] as const) {
  test(`${align}, scale ${scale}: drop beside the visible image creates columns`, async ({page}) => {
    await setup(page, align, scale)
    await beginDrag(page)
    const point = await mediaPoint(page, side)
    if (side === 'right') expect(point.distanceToRowEnd).toBeGreaterThan(70)
    await page.mouse.move(point.x, point.y, {steps: 4})
    await expectPreview(page, side)
    if (align === 'left' && scale === 1) {
      await page.screenshot({path: test.info().outputPath('image-column-preview.png')})
    }
    // Exercise the controller's sub-4px cached-hit branch in the same blank area.
    await page.mouse.move(point.x + 1, point.y)
    await expectPreview(page, side)
    if (scale === 1.5) {
      await page.evaluate(() => {
        const {viewport} = (window as any).mediaColumnDrop
        viewport.scrollTop = 10
      })
      await expectPreview(page, side)
    }
    await page.mouse.up()
    await expect.poll(() => page.evaluate(side => {
      const {doc, image, paragraph} = (window as any).mediaColumnDrop
      const group = doc.getBlockById(doc.root.childrenIds[0])
      return group.flavour === 'columns' && group.childrenIds.length === 2
        && group.getChildrenByIndex(side === 'right' ? 0 : 1).childrenIds.includes(image)
        && group.getChildrenByIndex(side === 'right' ? 1 : 0).childrenIds.includes(paragraph)
    }, side)).toBe(true)
    if (align === 'left' && scale === 1) {
      await page.evaluate(() => (window as any).mediaColumnDrop.doc.crud.undoManager.undo())
      await expect.poll(() => page.evaluate(() => {
        const {doc, paragraph, image, tail} = (window as any).mediaColumnDrop
        return doc.root.childrenIds.join() === [paragraph, image, tail].join()
      })).toBe(true)
      await page.evaluate(() => (window as any).mediaColumnDrop.doc.crud.undoManager.redo())
      await expect.poll(() => page.evaluate(() => {
        const {doc, paragraph, image} = (window as any).mediaColumnDrop
        const group = doc.root.firstChildren
        return group.flavour === 'columns' && group.firstChildren.childrenIds.includes(image)
          && group.getChildrenByIndex(1).childrenIds.includes(paragraph)
      })).toBe(true)
    }
  })
}

test('image center keeps full-row before/after indicators and caption remains editable', async ({page}) => {
  await setup(page)
  await beginDrag(page)
  for (const side of ['before', 'after'] as const) {
    const point = await mediaPoint(page, side)
    await page.mouse.move(point.x, point.y, {steps: 3})
    await expectPreview(page, side, false)
  }
  await page.keyboard.press('Escape')
  await page.mouse.up()
  const caption = await page.evaluate(() => (window as any).mediaColumnDrop.caption)
  await page.locator(`[data-block-id="${caption}"]`).click()
  await expect.poll(() => page.evaluate(() =>
    (window as any).mediaColumnDrop.doc.selection.value?.head.blockId,
  )).toBe(caption)
  await page.keyboard.type('x')
  await expect(page.locator(`[data-block-id="${caption}"]`)).toContainText('x')
})

test('an image in an existing column adds a sibling column', async ({page}) => {
  await setup(page, 'left', 1, 'column')
  await beginDrag(page)
  const point = await mediaPoint(page, 'right')
  await page.mouse.move(point.x, point.y, {steps: 3})
  await expectPreview(page, 'right')
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => {
    const {doc, target, paragraph, image} = (window as any).mediaColumnDrop
    const group = doc.getBlockById(target)
    return group.childrenIds.length === 3 && group.firstChildren.childrenIds.includes(image)
      && group.getChildrenByIndex(1).childrenIds.includes(paragraph)
  })).toBe(true)
})

test('an image in a callout keeps the existing restriction on column drops', async ({page}) => {
  await setup(page, 'left', 1, 'callout')
  await beginDrag(page)
  const point = await mediaPoint(page, 'right')
  await page.mouse.move(point.x, point.y, {steps: 3})
  await expect.poll(() => page.evaluate(() => {
    const {doc} = (window as any).mediaColumnDrop
    return doc.dragController._prevDragPosition
  })).toMatch(/^(before|after)$/)
  await page.keyboard.press('Escape')
  await page.mouse.up()
})

for (const [variant, scale] of [
  ['video', 1], ['video', 0.5], ['video', 1.5],
  ['video-empty', 1], ['video-embed', 1], ['video-link', 1],
] as const) {
  test(`${variant}, scale ${scale}: entering the right gutter directly resolves the video`, async ({page}) => {
    await setup(page, 'left', scale, 'root', variant)
    await beginDrag(page)
    const point = await mediaPoint(page, 'right')
    // Teleport into blank space: crossing the player first must not be required.
    await page.mouse.move(point.x, point.y)
    await expectPreview(page, 'right')
    await page.mouse.move(point.x + 1, point.y)
    await expectPreview(page, 'right')
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => {
      const {doc, image: video, paragraph} = (window as any).mediaColumnDrop
      const group = doc.root.firstChildren
      return group.flavour === 'columns' && group.firstChildren.childrenIds.includes(video)
        && group.getChildrenByIndex(1).childrenIds.includes(paragraph)
    })).toBe(true)
  })
}

test('video gutter in an existing column adds a sibling column', async ({page}) => {
  await setup(page, 'left', 1, 'column', 'video')
  await beginDrag(page)
  const point = await mediaPoint(page, 'right')
  await page.mouse.move(point.x, point.y)
  await expectPreview(page, 'right')
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => {
    const {doc, target, image: video, paragraph} = (window as any).mediaColumnDrop
    const group = doc.getBlockById(target)
    return group.childrenIds.length === 3 && group.firstChildren.childrenIds.includes(video)
      && group.getChildrenByIndex(1).childrenIds.includes(paragraph)
  })).toBe(true)
})

test('leaving the video row clears the stale side drop', async ({page}) => {
  await setup(page, 'left', 1, 'root', 'video')
  await beginDrag(page)
  const point = await mediaPoint(page, 'right')
  await page.mouse.move(point.x, point.y)
  await expectPreview(page, 'right')
  await page.mouse.move(1100, point.y)
  await expect.poll(() => page.evaluate(() => {
    const ctrl = (window as any).mediaColumnDrop.doc.dragController
    return {target: ctrl._prevBlock?.id ?? null, visible: getComputedStyle(ctrl._dropLine).display !== 'none'}
  })).toEqual({target: null, visible: false})
  await page.mouse.up()
  expect(await page.evaluate(() => {
    const {doc, paragraph, image, tail} = (window as any).mediaColumnDrop
    return doc.root.childrenIds
  })).toHaveLength(3)
})

test('audio uses the same narrow-block side hit without a flavour-specific path', async ({page}) => {
  await setup(page, 'left', 1, 'root', 'audio')
  await beginDrag(page)
  const point = await mediaPoint(page, 'right')
  await page.mouse.move(point.x, point.y)
  await expectPreview(page, 'right')
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => {
    const {doc, image: audio, paragraph} = (window as any).mediaColumnDrop
    const group = doc.root.firstChildren
    return group.flavour === 'columns' && group.firstChildren.childrenIds.includes(audio)
      && group.getChildrenByIndex(1).childrenIds.includes(paragraph)
  })).toBe(true)
})
