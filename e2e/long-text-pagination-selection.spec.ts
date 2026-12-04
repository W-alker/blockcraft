import {expect, test, type Page} from '@playwright/test'

async function countGapSelectionPixels(page: Page): Promise<number> {
  const clip = await page.evaluate(() => {
    const chromeSelectors = '.cdk-overlay-container, [data-blockcraft-root="true"] > :not([data-block-id]):not([data-block-zero-space])'
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(chromeSelectors))) {
      el.dataset['prevVisibility'] = el.style.visibility
      el.style.visibility = 'hidden'
    }
    const {block} = (window as any).__paginationSelection
    const marker = block.runtime.container.querySelector('[data-bc-inline-pagination-gap]') as HTMLElement
    const markerRect = marker.getBoundingClientRect()
    const sheetRect = (document.querySelector('.bc-page-sheet') as HTMLElement).getBoundingClientRect()
    return {
      x: Math.max(0, Math.floor(sheetRect.left - 8)),
      y: Math.max(0, Math.ceil(markerRect.top + 4)),
      width: Math.ceil(sheetRect.width + 16),
      height: Math.max(8, Math.floor(markerRect.height - 8)),
    }
  })
  let pngBase64 = ''
  try {
    const png = await page.screenshot({scale: 'css', clip})
    pngBase64 = png.toString('base64')
  } finally {
    await page.evaluate(() => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-prev-visibility]'))) {
        el.style.visibility = el.dataset['prevVisibility'] ?? ''
        delete el.dataset['prevVisibility']
      }
    })
  }
  return page.evaluate(async base64 => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const {data} = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let bluePixels = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      if (b > r + 15 && b > g + 8) {
        bluePixels++
      }
    }
    return bluePixels
  }, pngBase64)
}

async function selection(page: Page) {
  return page.evaluate(() => {
    const {doc} = (window as any).__paginationSelection
    const value = doc.selection.value
    return {anchor: value?.anchor?.offset, head: value?.head?.offset, collapsed: value?.collapsed}
  })
}

test('超长段落支持鼠标双向拖选与 Shift 跨页选择，正文保持不变', async ({page}) => {
  await page.setViewportSize({width: 1900, height: 1200})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol)
      && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).ng?.getComponent(
    document.querySelector('block-craft-editor'))?.doc)
  await page.evaluate(async () => {
    await document.fonts.ready
    const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    const home = (window as any).ng.getComponent(document.querySelector('playground-home'))
    const doc = editor.doc
    const pagination = doc.plugins.find((plugin: any) => plugin.name === 'pagination')
    pagination.disable()
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{
      insert: '跨页选择应保留完整正文与原有换行，BlockCraft Mac 测试文本。'.repeat(240),
    }]])
    home.ensureEditorInitialized(doc.schemas.createSnapshot('root', [editor.rootId, [paragraph]]))
    if (!doc.model.exists(paragraph.id)) {
      const count = doc.model.getChildrenIds(doc.rootId).length
      doc.crud.transact(() => {
        doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
        doc.crud.deleteBlocks(doc.rootId, 1, count)
      })
    }
    const release = doc.virtualization.acquireBlockViewLease([paragraph.id])
    ;(window as any).__paginationSelection = {doc, pagination, id: paragraph.id, release}
  })
  await page.waitForFunction(() => {
    const state = (window as any).__paginationSelection
    try { return !!state.doc.getBlockById(state.id) } catch { return false }
  })
  const baseline = await page.evaluate(() => {
    const state = (window as any).__paginationSelection
    state.block = state.doc.getBlockById(state.id)
    state.block.runtime.container.style.cssText = 'width:640px;font-size:16px;line-height:24px'
    state.pagination.updateConfig({
      pageSize: {width: 796, height: 360},
      margins: {top: 24, right: 78, bottom: 24, left: 78},
      pageGap: 24,
      header: undefined,
      footer: undefined,
    })
    state.pagination.enable()
    return JSON.stringify(state.doc.exportSnapshot())
  })
  await expect.poll(() => page.locator('[data-bc-inline-pagination-gap]').count()).toBeGreaterThan(3)

  const points = await page.evaluate(() => {
    const {doc, block} = (window as any).__paginationSelection
    const runtime = block.runtime
    const marker = runtime.container.querySelector('[data-bc-inline-pagination-gap]') as HTMLElement
    const sibling = marker.nextElementSibling
    const targetNode = sibling?.hasAttribute('data-bc-inline-page-slice')
      ? sibling.firstElementChild
      : sibling
    const next = runtime.scrollBlot.leaves.find((leaf: any) => leaf.domNode === targetNode)
    const cut = runtime.offsetOf(next)
    const glyph = (offset: number) => runtime.modelRangeToClientRects(offset, offset + 1)
      .filter((rect: DOMRect) => rect.width > 0.01).pop()
    block.setInlineRange(cut - 2)
    doc.selection.scrollSelectionIntoView()
    const before = glyph(cut - 2)
    const after = glyph(cut + 2)
    return {
      cut,
      before: {x: before.x + before.width / 4, y: before.y + before.height / 2},
      after: {x: after.x + after.width * 0.75, y: after.y + after.height / 2},
    }
  })
  for (const point of [points.before, points.after]) {
    expect(point.y).toBeGreaterThan(0)
    expect(point.y).toBeLessThan(1200)
  }

  for (const backwards of [false, true]) {
    const from = backwards ? points.after : points.before
    const to = backwards ? points.before : points.after
    // Collapse the previous range so dragging inside it cannot start native DnD.
    await page.mouse.click(from.x, from.y)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, {steps: 12})
    await page.mouse.up()
    await expect.poll(async () => {
      const value = await selection(page)
      return !value.collapsed && Math.min(value.anchor, value.head) < points.cut
        && Math.max(value.anchor, value.head) > points.cut
        && (backwards ? value.head < value.anchor : value.head > value.anchor)
    }).toBe(true)
    expect(await countGapSelectionPixels(page)).toBe(0)
  }

  // Selecting on Page 2 starting right at `cut` or mid-page must keep the DOM
  // Range confined to Page 2's slice and paint zero highlight in the page gap.
  for (const [rangeStart, rangeLen] of [[points.cut, 12], [points.cut + 25, 20]] as const) {
    const confinement = await page.evaluate(([start, len]) => {
      const {block} = (window as any).__paginationSelection
      block.setInlineRange(start, len)
      const sel = window.getSelection()!
      const domRange = sel.getRangeAt(0)
      const startSlice = (domRange.startContainer.nodeType === Node.ELEMENT_NODE
        ? domRange.startContainer as Element
        : domRange.startContainer.parentElement)?.closest('[data-bc-inline-page-slice]')
      const endSlice = (domRange.endContainer.nodeType === Node.ELEMENT_NODE
        ? domRange.endContainer as Element
        : domRange.endContainer.parentElement)?.closest('[data-bc-inline-page-slice]')
      const markerRect = block.runtime.container
        .querySelector('[data-bc-inline-pagination-gap]')
        .getBoundingClientRect()
      const rangeRect = domRange.getBoundingClientRect()
      return {
        sameSlice: !!startSlice && startSlice === endSlice,
        sliceIndex: startSlice?.getAttribute('data-bc-inline-page-slice'),
        belowGap: rangeRect.top >= markerRect.bottom - 1,
      }
    }, [rangeStart, rangeLen])
    expect(confinement).toEqual({sameSlice: true, sliceIndex: '1', belowGap: true})
    expect(await countGapSelectionPixels(page)).toBe(0)
  }

  for (const backwards of [false, true]) {
    const start = points.cut + (backwards ? 1 : -1)
    const caret = await page.evaluate(offset => {
      const {doc, block} = (window as any).__paginationSelection
      block.setInlineRange(offset)
      doc.selection.scrollSelectionIntoView()
      const rect = block.runtime.modelRangeToClientRects(offset, offset + 1)
        .filter((rect: DOMRect) => rect.width > 0.01).pop()
      return {x: rect.x + rect.width / 4, y: rect.y + rect.height / 2}
    }, start)
    await page.mouse.click(caret.x, caret.y)
    await expect.poll(async () => (await selection(page)).collapsed).toBe(true)
    const anchor = (await selection(page)).anchor
    expect(backwards ? anchor > points.cut : anchor < points.cut).toBe(true)
    for (let step = 1; step <= 3; step++) {
      await page.keyboard.press(backwards ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
      await expect.poll(() => selection(page)).toEqual({
        anchor, head: anchor + (backwards ? -step : step), collapsed: false,
      })
    }
  }

  const snapshot = await page.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const state = (window as any).__paginationSelection
    const snapshot = JSON.stringify(state.doc.exportSnapshot())
    state.release()
    return snapshot
  })
  expect(snapshot).toBe(baseline)
})

test('页底跨页切点处长拼音折行预编辑保持完整可见且续页正文不跳动', async ({page}, testInfo) => {
  await page.setViewportSize({width: 1900, height: 1200})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return ['http:', 'https:'].includes(url.protocol)
      && !['127.0.0.1', 'localhost'].includes(url.hostname)
      ? route.abort() : route.continue()
  })
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).ng?.getComponent(
    document.querySelector('block-craft-editor'))?.doc)

  await page.evaluate(async () => {
    await document.fonts.ready
    const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    const home = (window as any).ng.getComponent(document.querySelector('playground-home'))
    const doc = editor.doc
    const pagination = doc.plugins.find((plugin: any) => plugin.name === 'pagination')
    pagination.disable()
    const paragraph = doc.schemas.createSnapshot('paragraph', [[{
      insert: '页底输入法预编辑折行可见性回归测试，BlockCraft 跨页标题文本。'.repeat(120),
    }], {heading: 1}])
    home.ensureEditorInitialized(doc.schemas.createSnapshot('root', [editor.rootId, [paragraph]]))
    const release = doc.virtualization.acquireBlockViewLease([paragraph.id])
    const block = doc.getBlockById(paragraph.id)
    pagination.updateConfig({
      pageSize: {width: 796, height: 420},
      margins: {top: 48, right: 78, bottom: 48, left: 78},
      pageGap: 24,
      header: undefined,
      footer: undefined,
    })
    pagination.enable()
    ;(window as any).__imeWrapState = {doc, pagination, block, release}
  })
  await expect.poll(() => page.locator('[data-bc-inline-pagination-gap]').count()).toBeGreaterThan(2)

  const beforeIme = await page.evaluate(() => {
    const {doc, block} = (window as any).__imeWrapState
    const container = block.runtime.container as HTMLElement
    const slices = Array.from(container.querySelectorAll<HTMLElement>('[data-bc-inline-page-slice]'))
    const marker = container.querySelector<HTMLElement>('[data-bc-inline-pagination-gap]')!
    const nextLeaf = block.runtime.scrollBlot.leaves.find(
      (leaf: any) => leaf.domNode === slices[1].firstElementChild,
    )
    const cut = block.runtime.offsetOf(nextLeaf)
    doc.root.hostElement.focus({preventScroll: true})
    // Place collapsed caret on Page 1's last line inside `slice_0` (`cut - 1`).
    const endPoint = block.runtime.mapper.modelPointToDomPoint(container, cut - 1, 'before')
    const caretRange = document.createRange()
    caretRange.setStart(endPoint.node, endPoint.offset)
    caretRange.collapse(true)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(caretRange)
    doc.selection.recalculate()
    doc.selection.scrollSelectionIntoView()
    return {
      cut,
      slice0Rect: slices[0].getBoundingClientRect().toJSON(),
      slice1Top: slices[1].getBoundingClientRect().top,
      markerHeight: marker.getBoundingClientRect().height,
      clipPath: getComputedStyle(container).clipPath,
    }
  })
  expect(beforeIme.clipPath).toContain('polygon')

  const longPreedit = "a's'd".repeat(22)
  if (testInfo.project.name === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', {
      text: longPreedit,
      selectionStart: longPreedit.length,
      selectionEnd: longPreedit.length,
    })
    const duringIme = await page.evaluate(() => {
      const {block} = (window as any).__imeWrapState
      const container = block.runtime.container as HTMLElement
      const slices = Array.from(container.querySelectorAll<HTMLElement>('[data-bc-inline-page-slice]'))
      return {
        clipPath: getComputedStyle(container).clipPath,
        slice0Rect: slices[0].getBoundingClientRect().toJSON(),
        slice1Top: slices[1].getBoundingClientRect().top,
      }
    })
    expect(duringIme.clipPath).toBe('none')
    expect(duringIme.slice0Rect.height).toBeGreaterThan(beforeIme.slice0Rect.height + 24)
    expect(Math.abs(duringIme.slice1Top - beforeIme.slice1Top)).toBeLessThanOrEqual(2)

    // Verify the wrapped preedit line below the original Page 1 bottom is visibly painted.
    const wrappedBandClip = {
      x: Math.max(0, Math.floor(beforeIme.slice0Rect.x)),
      y: Math.max(0, Math.ceil(beforeIme.slice0Rect.bottom + 2)),
      width: Math.ceil(beforeIme.slice0Rect.width),
      height: Math.max(16, Math.floor(duringIme.slice0Rect.bottom - beforeIme.slice0Rect.bottom - 4)),
    }
    const png = await page.screenshot({scale: 'css', clip: wrappedBandClip})
    const inkPixels = await page.evaluate(async base64 => {
      const img = new Image()
      img.src = `data:image/png;base64,${base64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const {data} = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let dark = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 120 && data[i + 1] < 120 && data[i + 2] < 120) dark++
      }
      return dark
    }, png.toString('base64'))
    expect(inkPixels).toBeGreaterThan(50)

    await cdp.send('Input.insertText', {text: '啊萨达萨达大萨达撒旦'})
    await cdp.detach()
  } else {
    // WebKit / Firefox do not expose CDP native IME preedit injection; verify
    // root-level composition dispatch lifts clip-path and compensates slice growth.
    const duringSim = await page.evaluate(preedit => {
      const {doc, block} = (window as any).__imeWrapState
      const root = doc.root.hostElement as HTMLElement
      const container = block.runtime.container as HTMLElement
      const slices = Array.from(container.querySelectorAll<HTMLElement>('[data-bc-inline-page-slice]'))
      const textNode = window.getSelection()!.anchorNode as Text
      const orig = textNode.data
      root.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, cancelable: true}))
      textNode.data = orig + preedit
      root.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: true}))
      const result = {
        clipPath: getComputedStyle(container).clipPath,
        slice0Height: slices[0].getBoundingClientRect().height,
        slice1Top: slices[1].getBoundingClientRect().top,
      }
      textNode.data = orig
      root.dispatchEvent(new CompositionEvent('compositionend', {data: '啊萨达萨达大萨达撒旦', bubbles: true, cancelable: true}))
      return result
    }, longPreedit)
    expect(duringSim.clipPath).toBe('none')
    expect(duringSim.slice0Height).toBeGreaterThan(beforeIme.slice0Rect.height + 24)
    expect(Math.abs(duringSim.slice1Top - beforeIme.slice1Top)).toBeLessThanOrEqual(2)
  }

  await expect.poll(() => page.evaluate(() => {
    const {block} = (window as any).__imeWrapState
    return getComputedStyle(block.runtime.container).clipPath.includes('polygon')
      && block.textContent().includes('啊萨达萨达大萨达撒旦')
  })).toBe(true)

  await page.evaluate(() => (window as any).__imeWrapState.release())
})

test('双端远程协同并发编辑同段跨页正文时保持页底 IME 会话、本地光标与选区浮层正常', async ({browser}, testInfo) => {
  const room = `pagination-collab-e2e-${testInfo.project.name}-${Date.now()}`
  const ctxA = await browser.newContext({viewport: {width: 1600, height: 1100}})
  const ctxB = await browser.newContext({viewport: {width: 1600, height: 1100}})
  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()

  const setupPage = async (pg: Page) => {
    await pg.routeWebSocket('**/ng-cli-ws', socket => socket.close())
    await pg.addInitScript(roomName => {
      const NativeWS = window.WebSocket
      window.WebSocket = new Proxy(NativeWS, {
        construct(target, args) {
          try {
            const url = new URL(String(args[0]))
            if (url.hostname === '196.168.1.153' && url.port === '1234') {
              url.protocol = 'ws:'
              url.hostname = '127.0.0.1'
              url.port = '12345'
              url.pathname = `/${roomName}`
              args[0] = url.toString()
            }
          } catch {}
          return Reflect.construct(target, args)
        },
      })
    }, room)
    await pg.route('**/*', route => {
      const url = new URL(route.request().url())
      return ['http:', 'https:'].includes(url.protocol)
        && !['127.0.0.1', 'localhost'].includes(url.hostname)
        ? route.abort() : route.continue()
    })
  }

  try {
    await setupPage(pageA)
    await setupPage(pageB)

    await pageA.goto('/')
    await pageA.getByRole('button', {name: '初始化', exact: true}).click()
    await pageA.waitForFunction(() => !!(window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
    await pageA.getByRole('button', {name: '进入协同', exact: true}).click()
    await pageA.waitForFunction(() => !!(window as any).ng?.getComponent(document.querySelector('playground-home'))?.provider?.wsconnected)

    await pageB.goto('/')
    await pageB.getByRole('button', {name: '进入协同', exact: true}).click()
    await pageB.waitForFunction(() => {
      const home = (window as any).ng?.getComponent(document.querySelector('playground-home'))
      const editor = (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))
      return home?.provider?.wsconnected === true && editor?.doc?.isInitialized === true
    })

    const shared = await pageA.evaluate(async () => {
      await document.fonts.ready
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const paragraph = doc.schemas.createSnapshot('paragraph', [[{
        insert: '双端协同跨页稳定性验证正文，BlockCraft 分页切片投影。'.repeat(160),
      }]])
      const oldLen = doc.model.getChildrenIds(doc.rootId).length
      doc.selection.blur()
      doc.crud.undoManager.stopCapturing()
      doc.crud.transact(() => {
        doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph])
        if (oldLen > 0) doc.crud.deleteBlocks(doc.rootId, 1, oldLen)
      })
      doc.crud.undoManager.clearHistory()
      return {id: paragraph.id, len: doc.model.getTextLength(paragraph.id)}
    })

    await pageB.waitForFunction(({id, len}) => {
      const doc = (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc
      return doc?.model?.exists(id) && doc.model.getTextLength(id) === len
    }, shared)

    for (const pg of [pageA, pageB]) {
      await pg.evaluate(async id => {
        const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
        const pagination = doc.plugins.find((p: any) => p.name === 'pagination')
        pagination.enable()
        doc.virtualization?.acquireFullDocumentViewLease?.()
        ;(window as any).__collabPg = {doc, pagination, id}
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, shared.id)
    }

    await expect.poll(() => pageA.locator('[data-bc-inline-page-slice]').count()).toBeGreaterThan(2)

    await pageA.bringToFront()
    await pageA.evaluate(() => {
      const {doc, id} = (window as any).__collabPg
      const block = doc.getBlockById(id)
      const slice0 = block.runtime.container.querySelector('[data-bc-inline-page-slice="0"]') as HTMLElement
      const cut = (slice0.textContent || '').replace(/\u200B/g, '').length
      block.setInlineRange(Math.max(2, cut - 1), 0)
      doc.root.hostElement.focus({preventScroll: true})
      doc.selection.scrollSelectionIntoView?.()
    })

    const longPreedit = "a's'd".repeat(20)
    let cdpA: Awaited<ReturnType<typeof ctxA.newCDPSession>> | null = null
    if (testInfo.project.name === 'chromium') {
      cdpA = await ctxA.newCDPSession(pageA)
      await cdpA.send('Input.imeSetComposition', {
        text: longPreedit,
        selectionStart: longPreedit.length,
        selectionEnd: longPreedit.length,
      })
    } else {
      await pageA.evaluate(preedit => {
        const {doc} = (window as any).__collabPg
        const root = doc.root.hostElement as HTMLElement
        const textNode = window.getSelection()!.anchorNode as Text
        ;(window as any).__origImeText = textNode.data
        ;(window as any).__imeTextNode = textNode
        root.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, cancelable: true}))
        textNode.data = textNode.data + preedit
        root.dispatchEvent(new InputEvent('input', {bubbles: true, isComposing: true}))
      }, longPreedit)
    }

    // Remote peer concurrently edits the same paginated paragraph while local IME is active
    await pageB.evaluate(async () => {
      const {doc, id} = (window as any).__collabPg
      for (let i = 0; i < 4; i++) {
        const len = doc.model.getTextLength(id)
        doc.crud.replaceText(id, len, 0, '远端并发')
        await new Promise(resolve => setTimeout(resolve, 15))
      }
    })
    await pageA.waitForTimeout(80)

    // Composing slice must remain connected during concurrent remote updates
    const sliceStillIntact = await pageA.evaluate(() => {
      const {doc, id} = (window as any).__collabPg
      const block = doc.getBlockById(id)
      return block.runtime.container.querySelectorAll('[data-bc-inline-page-slice]').length > 2
        && doc.inputManger.compositionSession.phase === 'active'
    })
    expect(sliceStillIntact).toBe(true)

    if (cdpA) {
      await pageA.bringToFront()
      await cdpA.send('Input.insertText', {text: '本地协同落字'})
      await cdpA.detach()
    } else {
      await pageA.evaluate(() => {
        const {doc} = (window as any).__collabPg
        const root = doc.root.hostElement as HTMLElement
        const textNode = (window as any).__imeTextNode as Text
        textNode.data = (window as any).__origImeText
        root.dispatchEvent(new CompositionEvent('compositionend', {
          data: '本地协同落字',
          bubbles: true,
          cancelable: true,
        }))
      })
    }

    await expect.poll(async () => {
      const [a, b] = await Promise.all([
        pageA.evaluate(() => {
          const {doc, id} = (window as any).__collabPg
          const block = doc.getBlockById(id)
          return {
            text: block.textContent(),
            dom: Array.from(block.runtime.container.querySelectorAll('c-text')).map((n: any) => n.textContent).join(''),
            phase: doc.inputManger.compositionSession.phase,
            clip: getComputedStyle(block.runtime.container).clipPath,
          }
        }),
        pageB.evaluate(() => {
          const {doc, id} = (window as any).__collabPg
          return doc.getBlockById(id).textContent()
        }),
      ])
      return a.phase === 'idle'
        && a.text === b
        && a.dom === a.text
        && a.text.includes('本地协同落字')
        && a.text.includes('远端并发'.repeat(4))
        && a.clip.includes('polygon')
    }, {timeout: 10_000}).toBe(true)
  } finally {
    await ctxA.close()
    await ctxB.close()
  }
})
