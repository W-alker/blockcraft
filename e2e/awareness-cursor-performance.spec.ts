import {expect, test} from '@playwright/test'

test.setTimeout(90_000)

test('协同光标标签自动隐藏与悬停重显真实浏览器性能基准（CDP Layout / Zone / BCR）', async ({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'CDP layout counters are Chromium-only')

  await page.goto('/tests/overlay-zoom', {waitUntil: 'networkidle'})
  await page.waitForSelector('.blockcraft-cursor-tag', {state: 'attached'})
  await page.evaluate(() => document.fonts.ready)

  const frame = () =>
    page.evaluate(
      () =>
        new Promise<void>(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )

  // Inject 20 remote cursors (10 carets + 10 text ranges) across real editable paragraphs.
  const setupInfo = await page.evaluate(() => {
    const host = document.querySelector('bc-overlay-zoom-test')
    const comp = (window as any).ng?.getComponent?.(host)
    if (!comp?.editor?.doc || !comp?.mockAwareness) {
      throw new Error('OverlayZoomTestComponent dev handle unavailable')
    }
    const doc = comp.editor.doc
    const editableIds: string[] = []
    for (const childId of doc.root.childrenIds) {
      try {
        const b = doc.getBlockById(childId)
        if (doc.isEditable(b) && b.textLength >= 12) {
          editableIds.push(b.id)
        }
      } catch {
        // Ignore non-editable/unmounted blocks.
      }
    }
    if (editableIds.length === 0) throw new Error('No editable paragraphs found')

    // Detach the test page's own diagnostic scroll/resize audit subscription so
    // CDP & NgZone counters strictly measure BlockCraftAwareness itself.
    comp.subscriptions?.unsubscribe?.()

    // Remove the 2 initial demo cursors, then add 20 realistic collaborators.
    comp.mockAwareness.removeRemote(101)
    comp.mockAwareness.removeRemote(102)
    const cursorIds: number[] = []
    for (let i = 0; i < 20; i++) {
      const clientId = 500 + i
      cursorIds.push(clientId)
      const blockId = editableIds[i % editableIds.length]
      const offset = 2 + (i % 6)
      const isRange = i % 2 === 1
      comp.mockAwareness.upsertRemote(clientId, {
        user: {id: `perf-u-${i}`, name: `协作者 ${i + 1}`},
        cursor: {
          anchor: {blockId, type: 'text', offset},
          head: {blockId, type: 'text', offset: isRange ? offset + 6 : offset},
          commonParent: blockId,
        },
      })
    }

    const viewport: HTMLElement = comp.editor.container.nativeElement
    const state = ((window as any).__awaPerf = {
      phase: '',
      data: {} as Record<string, {rectReads: number; computedStyleReads: number; zoneTurns: number}>,
      cursorIds,
      editableIds,
      restore: () => {},
    })
    const origRect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      if (state.phase) state.data[state.phase].rectReads++
      return origRect.call(this)
    }
    const origComputed = window.getComputedStyle.bind(window)
    window.getComputedStyle = function (el: Element, pseudo?: string | null) {
      if (state.phase) state.data[state.phase].computedStyleReads++
      return origComputed(el, pseudo)
    }
    const zoneSub = doc.ngZone?.onUnstable?.subscribe(() => {
      if (state.phase) state.data[state.phase].zoneTurns++
    })
    state.restore = () => {
      Element.prototype.getBoundingClientRect = origRect
      window.getComputedStyle = origComputed
      zoneSub?.unsubscribe()
    }

    const vpRect = viewport.getBoundingClientRect()
    const firstPart = document.querySelector<HTMLElement>('.blockcraft-cursor > span')
    const firstRect = firstPart?.getBoundingClientRect()
    return {
      cursorCount: cursorIds.length,
      vpRect: {left: vpRect.left, top: vpRect.top, width: vpRect.width, height: vpRect.height},
      firstCaret: firstRect
        ? {x: firstRect.left + firstRect.width / 2, y: firstRect.top + firstRect.height / 2}
        : null,
    }
  })

  expect(setupInfo.cursorCount).toBe(20)
  expect(setupInfo.firstCaret).not.toBeNull()

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]),
    )

  const phases: Record<string, any> = {}
  const measurePhase = async (name: string, action: () => Promise<void>) => {
    await frame()
    const before = await metrics()
    const wallStart = Date.now()
    await page.evaluate(phaseName => {
      const s = (window as any).__awaPerf
      s.phase = phaseName
      s.data[phaseName] = {rectReads: 0, computedStyleReads: 0, zoneTurns: 0}
    }, name)
    await action()
    await frame()
    const wallMs = Date.now() - wallStart
    const data = await page.evaluate(() => {
      const s = (window as any).__awaPerf
      const result = s.data[s.phase]
      s.phase = ''
      return result
    })
    const after = await metrics()
    phases[name] = {
      ...data,
      wallMs,
      layoutCount: Math.round(after['LayoutCount'] - before['LayoutCount']),
      layoutMs: Number(((after['LayoutDuration'] - before['LayoutDuration']) * 1000).toFixed(2)),
      recalcStyleMs: Number(((after['RecalcStyleDuration'] - before['RecalcStyleDuration']) * 1000).toFixed(2)),
    }
  }

  // Wait for initial 3s auto-hide + fade-out to complete before testing hidden-state performance.
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.blockcraft-cursor-tag[data-visible="true"]').length === 0 &&
      document.querySelectorAll('.blockcraft-cursor-tag[data-visible="false"]').length === 20,
    undefined,
    {timeout: 6000},
  )
  await page.waitForTimeout(250)

  // Phase 1: 40 scroll steps while all 20 labels are hidden -> 0 BCR reads, 0 zone turns.
  await measurePhase('hiddenScroll40', async () => {
    await page.evaluate(async () => {
      const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
      const vp: HTMLElement = comp.editor.container.nativeElement
      for (let i = 0; i < 40; i++) {
        vp.scrollTop = (i % 2 === 0 ? 1 : 0) * 180 + (i % 5) * 10
        await new Promise<void>(r => requestAnimationFrame(() => r()))
      }
      vp.scrollTop = 0
    })
  })

  // Phase 2: 60 frames × 4 pointermove burst (240 events) sweeping blank area -> hit-box cache hit!
  await measurePhase('pointerSweepCached240', async () => {
    await page.evaluate(async ({vpLeft, vpTop}) => {
      const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
      const vp: HTMLElement = comp.editor.container.nativeElement
      for (let f = 0; f < 60; f++) {
        for (let b = 0; b < 4; b++) {
          vp.dispatchEvent(
            new PointerEvent('pointermove', {
              clientX: vpLeft + 12 + ((f + b) % 10),
              clientY: vpTop + 12 + (f % 40),
              pointerType: 'mouse',
              buttons: 0,
            }),
          )
        }
        await new Promise<void>(r => requestAnimationFrame(() => r()))
      }
    }, {vpLeft: setupInfo.vpRect.left, vpTop: setupInfo.vpRect.top})
  })

  // Phase 3: 40 hover enter/leave toggles over a real caret -> smooth, 0 zone turns.
  const caretPos = await page.evaluate(() => {
    const part = document.querySelector<HTMLElement>('.blockcraft-cursor > span')!
    const r = part.getBoundingClientRect()
    return {x: r.left + r.width / 2, y: r.top + r.height / 2}
  })
  await measurePhase('hoverToggle40', async () => {
    await page.evaluate(async ({x, y, vpLeft, vpTop}) => {
      const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
      const vp: HTMLElement = comp.editor.container.nativeElement
      for (let i = 0; i < 40; i++) {
        const hit = i % 2 === 0
        vp.dispatchEvent(
          new PointerEvent('pointermove', {
            clientX: hit ? x + 4 : vpLeft + 8,
            clientY: hit ? y : vpTop + 8,
            pointerType: 'mouse',
            buttons: 0,
          }),
        )
        await new Promise<void>(r => requestAnimationFrame(() => r()))
      }
    }, {x: caretPos.x, y: caretPos.y, vpLeft: setupInfo.vpRect.left, vpTop: setupInfo.vpRect.top})
  })

  // Phase 4: 50 awareness heartbeats × 20 cursors = 1,000 identical updates -> 0 BCR reads, 0 layouts.
  await measurePhase('heartbeats1000', async () => {
    await page.evaluate(() => {
      const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
      const s = (window as any).__awaPerf
      for (let round = 0; round < 50; round++) {
        for (const id of s.cursorIds) {
          const cur = comp.mockAwareness.getStates().get(id)
          comp.mockAwareness.upsertRemote(id, {
            user: {...cur.user},
            cursor: {
              anchor: {...cur.cursor.anchor},
              head: {...cur.cursor.head},
              commonParent: cur.cursor.commonParent,
            },
          })
        }
      }
    })
  })

  // Phase 5: Trigger remote move on all 20 cursors (all 20 visible) then scroll 24 frames.
  await page.evaluate(() => {
    const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
    const s = (window as any).__awaPerf
    s.cursorIds.forEach((id: number, idx: number) => {
      const cur = comp.mockAwareness.getStates().get(id)
      comp.mockAwareness.upsertRemote(id, {
        user: {...cur.user},
        cursor: {
          ...cur.cursor,
          anchor: {...cur.cursor.anchor, offset: 3 + (idx % 5)},
          head: {...cur.cursor.head, offset: cur.cursor.head.offset + 1},
        },
      })
    })
  })
  await measurePhase('visibleScroll24', async () => {
    await page.evaluate(async () => {
      const comp = (window as any).ng.getComponent(document.querySelector('bc-overlay-zoom-test'))
      const vp: HTMLElement = comp.editor.container.nativeElement
      for (let i = 0; i < 24; i++) {
        vp.scrollTop = (i % 2 === 0 ? 1 : 0) * 160
        await new Promise<void>(r => requestAnimationFrame(() => r()))
      }
      vp.scrollTop = 0
    })
  })

  await page.evaluate(() => (window as any).__awaPerf?.restore?.())
  await cdp.detach()

  // eslint-disable-next-line no-console
  console.log('[awa-e2e-perf]', JSON.stringify(phases, null, 2))

  // Strict performance invariants (isolated to BlockCraftAwareness):
  // 1) 40 hidden scroll frames perform 0 BCR reads, 0 getComputedStyle reads, 0 Angular zone turns!
  expect(phases['hiddenScroll40'].rectReads).toBe(0)
  expect(phases['hiddenScroll40'].computedStyleReads).toBe(0)
  expect(phases['hiddenScroll40'].zoneTurns).toBe(0)
  expect(phases['hiddenScroll40'].layoutCount).toBe(0)
  // 2) 240 pointermove events across 60 frames hit the AABB cache (only 1st-frame cache build, 0 layouts, 0 zone turns)!
  expect(phases['pointerSweepCached240'].zoneTurns).toBe(0)
  expect(phases['pointerSweepCached240'].rectReads).toBeLessThanOrEqual(40)
  expect(phases['pointerSweepCached240'].computedStyleReads).toBe(0)
  expect(phases['pointerSweepCached240'].layoutCount).toBe(0)
  // 3) 40 hover enter/leave toggles trigger <= 2 getComputedStyle reads (down from 200 before bounds fast-path), 0 zone turns, low layout cost!
  expect(phases['hoverToggle40'].zoneTurns).toBe(0)
  expect(phases['hoverToggle40'].computedStyleReads).toBeLessThanOrEqual(2)
  expect(phases['hoverToggle40'].rectReads).toBeLessThanOrEqual(25)
  expect(phases['hoverToggle40'].layoutMs).toBeLessThan(15)
  // 4) 1,000 awareness heartbeats trigger 0 BCR reads, 0 getComputedStyle reads, 0 layouts, 0 zone turns!
  expect(phases['heartbeats1000'].rectReads).toBe(0)
  expect(phases['heartbeats1000'].computedStyleReads).toBe(0)
  expect(phases['heartbeats1000'].layoutCount).toBe(0)
  expect(phases['heartbeats1000'].zoneTurns).toBe(0)
  // 5) 24 visible scroll frames trigger 0 zone turns, 0 getComputedStyle reads on Chrome, and stay within frame budget.
  expect(phases['visibleScroll24'].zoneTurns).toBe(0)
  expect(phases['visibleScroll24'].computedStyleReads).toBe(0)
  expect(phases['visibleScroll24'].layoutMs).toBeLessThan(30)
})
