import {Injector, provideZonelessChangeDetection} from '@angular/core'
import {TestBed} from '@angular/core/testing'
import {BehaviorSubject, Subject} from 'rxjs'
import * as Y from 'yjs'
import {
  BlockCraftDoc,
  BlockNodeType,
  DOC_ADAPTER_SERVICE_TOKEN,
  DOC_FILE_SERVICE_TOKEN,
  DOC_LINK_PREVIEWER_SERVICE_TOKEN,
  DOC_MESSAGE_SERVICE_TOKEN,
  type DeltaInsert,
  EditableBlockComponent,
  FloatTextToolbarPlugin,
  INLINE_ELEMENT_TAG,
  INLINE_TEXT_NODE_TAG,
  InlineLinkExtension,
  ParagraphBlockSchema,
  RootBlockSchema,
  SchemaManager,
} from '@ccc/blockcraft'
import {BgTagNavigationPlugin} from './bg-tag-navigation.plugin'
import type {
  BgTagNavigationPluginOptions,
  BgTagNavigationPresenter,
  BgTagNavigationPresenterContext,
  BgTagNavigationState,
} from './types'
import {BgTagNavigationToolbarComponent} from './widgets/bg-tag-navigation-toolbar.component'

interface MockBlockSpec {
  id: string
  deltas: DeltaInsert[]
  mounted?: boolean
}

function flushMicrotasks(turns = 4): Promise<void> {
  return Array.from({length: turns}).reduce<Promise<void>>(
    promise => promise.then(() => Promise.resolve()),
    Promise.resolve(),
  )
}

function createHarness(
  blocks: MockBlockSpec[],
  options: {
    readonly?: boolean
    virtualizationEnabled?: boolean
    pluginOptions?: BgTagNavigationPluginOptions
  } = {},
) {
  const scrollContainer = document.createElement('div')
  scrollContainer.setAttribute('data-bg-tag-nav-test', 'true')
  const rootHost = document.createElement('div')
  rootHost.setAttribute('data-blockcraft-root', 'true')
  scrollContainer.appendChild(rootHost)
  document.body.appendChild(scrollContainer)

  const blockDeltas = new Map<string, DeltaInsert[]>()
  const mountedIds = new Set<string>()
  const blockMap = new Map<string, EditableBlockComponent>()
  const blockOrder: string[] = []
  const bgElementsByBlock = new Map<string, HTMLElement[]>()

  const buildBlockDom = (id: string, deltas: DeltaInsert[]) => {
    const existing = blockMap.get(id)
    if (existing) {
      existing.hostElement.remove()
    }
    const host = document.createElement('div')
    host.setAttribute('data-block-id', id)
    host.setAttribute('data-node-type', 'editable')
    const container = document.createElement('div')
    container.className = 'edit-container'
    host.appendChild(container)
    host.scrollIntoView = vi.fn()

    const nodeOffsets = new Map<Node, number>()
    const domNodes: Array<{node: Text; start: number; end: number}> = []
    const bgEls: HTMLElement[] = []

    let offset = 0
    for (const delta of deltas) {
      if (typeof delta.insert !== 'string') {
        offset += 1
        continue
      }
      const cElement = document.createElement(INLINE_ELEMENT_TAG)
      const attrs = delta.attributes as Record<string, unknown> | undefined
      if (typeof attrs?.['a:bg'] === 'string') {
        cElement.setAttribute('bg', attrs['a:bg'])
        bgEls.push(cElement)
      }
      if (typeof attrs?.['a:link'] === 'string') {
        cElement.setAttribute('link', attrs['a:link'])
      }
      const cText = document.createElement(INLINE_TEXT_NODE_TAG)
      const textNode = document.createTextNode(delta.insert)
      cText.appendChild(textNode)
      cElement.appendChild(cText)
      container.appendChild(cElement)

      nodeOffsets.set(cElement, offset)
      nodeOffsets.set(textNode, offset)
      domNodes.push({node: textNode, start: offset, end: offset + delta.insert.length})
      offset += delta.insert.length
    }

    rootHost.appendChild(host)
    bgElementsByBlock.set(id, bgEls)

    const block = Object.create(EditableBlockComponent.prototype) as EditableBlockComponent
    Object.assign(block as any, {
      _native: {id, flavour: 'paragraph', nodeType: BlockNodeType.editable},
      _containerElement: container,
      hostElement: host,
      onDestroy$: new Subject<void>(),
      _runtime: {
        mapper: {
          domPointToModelPoint: vi.fn((_root: Node, node: Node, domOffset: number) => {
            const base = nodeOffsets.get(node)
            if (base === undefined) throw new Error('unknown dom point')
            return base + domOffset
          }),
          modelRangeToDomRange: vi.fn((_root: Node, start: number, end = start) => {
            const range = document.createRange()
            const startEntry = domNodes.find(entry => start >= entry.start && start < entry.end) ?? domNodes[0]
            const endEntry = domNodes.find(entry => end > entry.start && end <= entry.end) ?? startEntry
            range.setStart(startEntry.node, Math.max(0, start - startEntry.start))
            range.setEnd(endEntry.node, Math.max(0, end - endEntry.start))
            return range
          }),
        },
      },
    })
    blockMap.set(id, block)
    return block
  }

  for (const spec of blocks) {
    blockOrder.push(spec.id)
    blockDeltas.set(spec.id, spec.deltas)
    if (spec.mounted !== false) {
      mountedIds.add(spec.id)
      buildBlockDom(spec.id, spec.deltas)
    }
  }

  const afterInit$ = new BehaviorSubject<any>({id: 'root', hostElement: rootHost})
  const onDestroy$ = new Subject<void>()
  const selectionChange$ = new BehaviorSubject<any>(null)
  const textChange$ = new Subject<any>()
  const structureChange$ = new Subject<any>()
  const viewScaleChange$ = new BehaviorSubject<number>(1)

  interface CreatedOverlay {
    params: any
    close$: Subject<any>
    onDestroy?: () => void
    overlayElement: HTMLElement
    inputs: Record<string, unknown>
    scopeChange$: Subject<'same-text' | 'all'>
    navigate$: Subject<'prev' | 'next'>
    updatePosition: ReturnType<typeof vi.fn>
    disposed: boolean
  }

  const overlays: CreatedOverlay[] = []
  const createdFakeRanges: Array<{
    range: any
    spans: HTMLElement[]
    destroyed: boolean
  }> = []

  const scrollToBlock = vi.fn(async (blockId: string) => {
    if (!blockDeltas.has(blockId)) return false
    mountedIds.add(blockId)
    buildBlockDom(blockId, blockDeltas.get(blockId)!)
    return true
  })

  const releasedLeases: string[] = []
  const acquireBlockViewLease = vi.fn((blockIds: readonly string[]) => {
    const snapshot = [...blockIds]
    return () => {
      releasedLeases.push(...snapshot)
    }
  })

  const getTextDeltas = vi.fn((id: string) => blockDeltas.get(id))
  const setCursorAt = vi.fn((block: EditableBlockComponent, offset: number) => {
    selectionChange$.next({
      collapsed: true,
      start: {type: 'text', blockId: block.id, offset},
    })
  })

  const doc: any = {
    rootId: 'root',
    isReadonly: options.readonly ?? false,
    scrollContainer,
    root: {id: 'root', hostElement: rootHost, onDestroy$: new Subject<void>()},
    afterInit$,
    onDestroy$,
    event: {status: {isComposing: false}},
    placement: {state: 'idle'},
    dragController: {state: 'idle'},
    viewScale: {change$: viewScaleChange$},
    virtualization: {
      enabled: options.virtualizationEnabled ?? false,
      scrollToBlock,
      acquireBlockViewLease,
    },
    vm: {
      isMounted: (id: string) => mountedIds.has(id),
    },
    model: {
      getChildrenIds: (id: string) => (id === 'root' ? blockOrder : []),
      getNodeType: (id: string) => (id === 'root' ? BlockNodeType.root : blockDeltas.has(id) ? BlockNodeType.editable : undefined),
      getFlavour: (id: string) => (blockDeltas.has(id) ? 'paragraph' : undefined),
      getPrimitiveProp: () => undefined,
      getTextDeltas,
      textChange$,
      structureChange$,
    },
    isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
    getBlockById: (id: string) => {
      const block = blockMap.get(id)
      if (!block || !mountedIds.has(id)) throw new Error(`Block ${id} not mounted`)
      return block
    },
    selection: {
      selectionChange$,
      setSelection: vi.fn(),
      setCursorAt,
      createFakeRange: vi.fn((range: any) => {
        const span = document.createElement('span')
        span.className = 'blockcraft-cursor'
        const frag = document.createElement('span')
        frag.scrollIntoView = vi.fn()
        span.appendChild(frag)
        rootHost.appendChild(span)
        const record = {
          range,
          spans: [span],
          destroyed: false,
        }
        createdFakeRanges.push(record)
        return {
          fakeSpans: [span],
          destroy: vi.fn(() => {
            record.destroyed = true
            span.remove()
          }),
        }
      }),
    },
    overlayService: {
      createConnectedOverlay: vi.fn((params: any, close$: Subject<any>, onDestroy?: () => void) => {
        const overlayElement = document.createElement('div')
        overlayElement.setAttribute('data-bg-tag-nav-test', 'true')
        document.body.appendChild(overlayElement)

        const scopeChange$ = new Subject<'same-text' | 'all'>()
        const navigate$ = new Subject<'prev' | 'next'>()
        const inputs: Record<string, unknown> = {}
        let attached = true
        const updatePosition = vi.fn()

        const record: CreatedOverlay = {
          params,
          close$,
          onDestroy,
          overlayElement,
          inputs,
          scopeChange$,
          navigate$,
          updatePosition,
          disposed: false,
        }
        overlays.push(record)

        close$.subscribe(() => {
          if (record.disposed) return
          record.disposed = true
          attached = false
          onDestroy?.()
          overlayElement.remove()
        })

        return {
          overlayRef: {
            overlayElement,
            hasAttached: () => attached,
            dispose: () => {
              attached = false
              overlayElement.remove()
            },
          },
          componentRef: {
            setInput: vi.fn((name: string, value: unknown) => {
              inputs[name] = value
            }),
            instance: {
              scopeChange: scopeChange$,
              navigate: navigate$,
            },
          },
          updatePosition,
        }
      }),
    },
  }

  const plugin = new BgTagNavigationPlugin(options.pluginOptions)
  ;(plugin as any).doc = doc
  plugin.init()

  const clickBg = (blockId: string, bgIndex = 0, init: MouseEventInit = {}) => {
    const el = bgElementsByBlock.get(blockId)?.[bgIndex]
    if (!el) throw new Error(`Missing bg element ${blockId}[${bgIndex}]`)
    const textEl = el.querySelector(INLINE_TEXT_NODE_TAG) ?? el
    const event = new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1, ...init})
    textEl.dispatchEvent(event)
    return {el, event}
  }

  return {
    doc,
    plugin,
    rootHost,
    scrollContainer,
    overlays,
    createdFakeRanges,
    scrollToBlock,
    acquireBlockViewLease,
    releasedLeases,
    getTextDeltas,
    setCursorAt,
    blockDeltas,
    blockMap,
    bgElementsByBlock,
    selectionChange$,
    textChange$,
    structureChange$,
    clickBg,
    buildBlockDom,
    cleanup: () => {
      plugin.destroy()
      document.querySelectorAll('[data-bg-tag-nav-test]').forEach(el => el.remove())
    },
  }
}

describe('BgTagNavigationPlugin', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.querySelectorAll('[data-bg-tag-nav-test]').forEach(el => el.remove())
  })

  it('opens on tag click in readonly mode without mutating selection, reuses one persistent overlay, and navigates circularly', async () => {
    const h = createHarness(
      [
        {
          id: 'p1',
          deltas: [
            {insert: '风险', attributes: {'a:bg': 'r1'}},
            {insert: ' '},
            {insert: '结论', attributes: {'a:bg': 'rb'}},
          ],
        },
        {
          id: 'p2',
          deltas: [{insert: '风险', attributes: {'a:bg': 'rb'}}],
        },
      ],
      {readonly: true},
    )

    try {
      expect(h.rootHost.getAttribute('data-bc-bg-tag-nav')).toBe('true')

      h.clickBg('p1', 0)

      expect(h.plugin.isOpen).toBe(true)
      expect(h.overlays).toHaveLength(1)
      expect(h.overlays[0].params.allowReadonly).toBe(true)
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'same-text',
        label: '风险',
        currentIndex: 0,
        total: 2,
        sameTextCount: 2,
        allCount: 3,
      })

      // Clear scan spy after initial cache build; repeated jumps should perform 0 delta scans
      h.getTextDeltas.mockClear()

      // Next -> p2:风险 (reuses the single persistent overlay and swaps block lease)
      await h.plugin.navigate('next')
      expect(h.plugin.activeEntry?.blockId).toBe('p2')
      expect(h.overlays).toHaveLength(1)
      expect(h.overlays[0].disposed).toBe(false)
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'same-text',
        currentIndex: 1,
        total: 2,
      })
      expect(h.acquireBlockViewLease).toHaveBeenCalledWith(['p2'])
      expect(h.releasedLeases).toContain('p1')
      expect(h.getTextDeltas).not.toHaveBeenCalled()
      expect(h.setCursorAt).not.toHaveBeenCalled()
      expect(h.createdFakeRanges).toHaveLength(1)
      expect(h.createdFakeRanges[0].spans[0].classList.contains('bc-bg-tag-jump-highlight')).toBe(true)

      // Next again -> wraps circularly back to p1:风险
      await h.plugin.navigate('next')
      expect(h.plugin.activeEntry?.blockId).toBe('p1')
      expect(h.overlays).toHaveLength(1)
      expect(h.overlays[0].inputs['currentIndex']).toBe(0)
      expect(h.getTextDeltas).not.toHaveBeenCalled()

      // Prev from index 0 -> wraps circularly to last match p2:风险
      await h.plugin.navigate('prev')
      expect(h.plugin.activeEntry?.blockId).toBe('p2')
      expect(h.overlays[0].inputs['currentIndex']).toBe(1)
    } finally {
      h.cleanup()
    }
  })

  it('switches collapsed caret in edit mode on jump, toggles same-text/all scopes, and reuses the persistent overlay', async () => {
    const h = createHarness([
      {
        id: 'p1',
        deltas: [
          {insert: '风险', attributes: {'a:bg': 'r1'}},
          {insert: ' '},
          {insert: '结论', attributes: {'a:bg': 'rb'}},
        ],
      },
      {
        id: 'p2',
        deltas: [{insert: '待办', attributes: {'a:bg': 'r1'}}],
      },
    ])

    try {
      h.clickBg('p1', 0)
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'same-text',
        currentIndex: 0,
        total: 1,
        sameTextCount: 1,
        allCount: 3,
      })

      // Only 1 same-text match -> navigate is a no-op
      expect(await h.plugin.navigate('next')).toBe(false)

      // Switch to 'all' -> 3 total tags, stays on p1:风险 (index 0)
      h.plugin.setScope('all')
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'all',
        currentIndex: 0,
        total: 3,
      })

      // Jump within the same block (p1:风险 -> p1:结论) moves collapsed caret to end of 结论 (offset 5)
      await h.plugin.navigate('next')
      expect(h.plugin.activeEntry?.label).toBe('结论')
      expect(h.setCursorAt).toHaveBeenCalledWith(h.blockMap.get('p1'), 5)
      expect(h.overlays).toHaveLength(1)
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'all',
        label: '结论',
        currentIndex: 1,
        total: 3,
      })
      expect(h.overlays[0].updatePosition).toHaveBeenCalled()

      // Jump to p2:待办 reuses persistent overlay and moves caret to p2 offset 2
      await h.plugin.navigate('next')
      expect(h.plugin.activeEntry?.blockId).toBe('p2')
      expect(h.plugin.activeEntry?.label).toBe('待办')
      expect(h.setCursorAt).toHaveBeenCalledWith(h.blockMap.get('p2'), 2)
      expect(h.overlays).toHaveLength(1)
      expect(h.overlays[0].inputs).toMatchObject({
        scope: 'all',
        label: '待办',
        currentIndex: 2,
        total: 3,
      })
    } finally {
      h.cleanup()
    }
  })

  it('reveals both unmounted and offscreen-mounted virtualized blocks before highlighting and scrolling', async () => {
    const h = createHarness(
      [
        {id: 'p1', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}], mounted: true},
        {id: 'p50', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}], mounted: true},
        {id: 'p99', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}], mounted: false},
      ],
      {virtualizationEnabled: true},
    )

    try {
      // Simulate a real viewport where p50 is mounted (e.g. pinned) but offscreen below.
      vi.spyOn(h.scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 400))
      vi.spyOn(h.blockMap.get('p1')!.hostElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 600, 30))
      vi.spyOn(h.blockMap.get('p50')!.hostElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 1200, 600, 30))

      h.clickBg('p1', 0)
      expect(h.overlays[0].inputs['total']).toBe(3)

      // Mounted-but-offscreen target still uses scrollToBlock so virtual spacers never trap scrolling
      expect(await h.plugin.navigate('next')).toBe(true)
      expect(h.scrollToBlock).toHaveBeenCalledWith('p50')
      expect(h.plugin.activeEntry?.blockId).toBe('p50')

      // Unmounted target reveals via scrollToBlock
      expect(await h.plugin.navigate('next')).toBe(true)
      expect(h.scrollToBlock).toHaveBeenCalledWith('p99')
      expect(h.plugin.activeEntry?.blockId).toBe('p99')
      expect(h.createdFakeRanges.at(-1)?.range.from.blockId).toBe('p99')
    } finally {
      h.cleanup()
    }
  })

  it('ignores link+bg clicks, double clicks, and non-collapsed drag selections', () => {
    const h = createHarness([
      {
        id: 'p1',
        deltas: [
          {insert: '链接标签', attributes: {'a:bg': 'r1', 'a:link': 'https://example.com'}},
          {insert: ' '},
          {insert: '普通标签', attributes: {'a:bg': 'r1'}},
        ],
      },
    ])

    try {
      // Link takes precedence over bg-tag toolbar
      h.clickBg('p1', 0)
      expect(h.plugin.isOpen).toBe(false)

      // Double-click ignored
      h.clickBg('p1', 1, {detail: 2})
      expect(h.plugin.isOpen).toBe(false)

      // Non-collapsed selection ignored
      const range = document.createRange()
      const textNode = h.bgElementsByBlock.get('p1')![1].querySelector(INLINE_TEXT_NODE_TAG)!.firstChild!
      range.setStart(textNode, 0)
      range.setEnd(textNode, 2)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)

      h.clickBg('p1', 1)
      expect(h.plugin.isOpen).toBe(false)

      sel.removeAllRanges()
      h.clickBg('p1', 1)
      expect(h.plugin.isOpen).toBe(true)
    } finally {
      window.getSelection()?.removeAllRanges()
      h.cleanup()
    }
  })

  it('does not immediately close on BehaviorSubject selectionChange$ initial replay, and closes on subsequent outside actions', async () => {
    const h = createHarness([
      {id: 'p1', deltas: [{insert: '普通前文'}, {insert: '风险', attributes: {'a:bg': 'r1'}}]},
      {id: 'p2', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}]},
    ])

    try {
      // Pre-populate selectionChange$ BehaviorSubject with an unrelated selection before clicking
      h.selectionChange$.next({
        collapsed: true,
        start: {type: 'text', blockId: 'p2', offset: 0},
      })

      h.clickBg('p1', 0)
      expect(h.plugin.isOpen).toBe(true)

      // Subsequent non-collapsed selection closes toolbar (avoids colliding with FloatTextToolbar)
      h.selectionChange$.next({
        collapsed: false,
        start: {type: 'text', blockId: 'p1', offset: 4},
      })
      expect(h.plugin.isOpen).toBe(false)

      // Reopen and verify Escape closes
      h.clickBg('p1', 0)
      expect(h.plugin.isOpen).toBe(true)
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
      expect(h.plugin.isOpen).toBe(false)

      // Reopen and verify clicking inside overlay stays open while outside pointerdown closes
      h.clickBg('p1', 0)
      expect(h.plugin.isOpen).toBe(true)
      h.overlays.at(-1)!.overlayElement.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
      expect(h.plugin.isOpen).toBe(true)
      document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
      expect(h.plugin.isOpen).toBe(false)
    } finally {
      h.cleanup()
    }
  })

  it('refreshes counts on live model updates, closes when active tag is removed, and auto-clears temporary highlight', async () => {
    vi.useFakeTimers()
    const h = createHarness(
      [
        {id: 'p1', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}]},
        {id: 'p2', deltas: [{insert: '风险', attributes: {'a:bg': 'r1'}}]},
      ],
      {pluginOptions: {highlightDurationMs: 1200}},
    )

    try {
      h.clickBg('p1', 0)
      await h.plugin.navigate('next')
      expect(h.createdFakeRanges).toHaveLength(1)
      expect(h.createdFakeRanges[0].destroyed).toBe(false)

      // Highlight clears automatically after configured duration
      vi.advanceTimersByTime(1200)
      expect(h.createdFakeRanges[0].destroyed).toBe(true)

      // Model adds another same-text tag in p1 -> incremental scan only reads p1 (not p2)
      h.getTextDeltas.mockClear()
      h.blockDeltas.set('p1', [
        {insert: '风险', attributes: {'a:bg': 'r1'}},
        {insert: ' '},
        {insert: '风险', attributes: {'a:bg': 'r1'}},
      ])
      h.textChange$.next({blockIds: ['p1']})
      await flushMicrotasks()
      expect(h.getTextDeltas).toHaveBeenCalledTimes(1)
      expect(h.getTextDeltas).toHaveBeenCalledWith('p1')
      expect(h.overlays.at(-1)!.inputs).toMatchObject({
        currentIndex: 2,
        total: 3,
      })

      // Active tag removed from p2 -> toolbar closes cleanly
      h.blockDeltas.set('p2', [{insert: '普通文本'}])
      h.textChange$.next({blockIds: ['p2']})
      await flushMicrotasks()
      expect(h.plugin.isOpen).toBe(false)
    } finally {
      h.cleanup()
    }
  })

  it('supports a host-supplied custom presenter without touching the built-in CDK overlay', async () => {
    const hostPanel = document.createElement('div')
    hostPanel.setAttribute('data-bg-tag-nav-test', 'true')
    document.body.appendChild(hostPanel)

    const states: BgTagNavigationState[] = []
    let capturedCtx: BgTagNavigationPresenterContext | null = null
    const updatePosition = vi.fn()
    const dispose = vi.fn()

    const h = createHarness(
      [
        {
          id: 'p1',
          deltas: [
            {insert: '风险', attributes: {'a:bg': 'r1'}},
            {insert: ' '},
            {insert: '结论', attributes: {'a:bg': 'rb'}},
          ],
        },
        {
          id: 'p2',
          deltas: [{insert: '风险', attributes: {'a:bg': 'rb'}}],
        },
      ],
      {
        pluginOptions: {
          presenter: (ctx): BgTagNavigationPresenter => {
            capturedCtx = ctx
            return {
              update: state => states.push(state),
              updatePosition,
              containsTarget: node => hostPanel.contains(node),
              dispose,
            }
          },
        },
      },
    )

    try {
      h.clickBg('p1', 0)

      expect(h.overlays).toHaveLength(0)
      expect(capturedCtx).toBeTruthy()
      expect(states.at(-1)).toMatchObject({
        open: true,
        scope: 'same-text',
        currentIndex: 0,
        total: 2,
        sameTextCount: 2,
        allCount: 3,
      })
      expect(states.at(-1)?.allEntries.map(e => e.label)).toEqual(['风险', '结论', '风险'])

      // Pointerdown inside custom host UI must NOT dismiss the session
      hostPanel.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
      expect(h.plugin.isOpen).toBe(true)

      // Drive navigation directly through presenter context
      await capturedCtx!.navigate('next')
      expect(h.plugin.activeEntry?.blockId).toBe('p2')
      expect(states.at(-1)).toMatchObject({currentIndex: 1, total: 2})
      expect(updatePosition).toHaveBeenCalled()

      // Jump directly to a specific entry (e.g. host outline/list item)
      const conclusionEntry = states.at(-1)!.allEntries[1]
      await capturedCtx!.navigateTo(conclusionEntry)
      expect(h.plugin.activeEntry?.label).toBe('结论')
      expect(h.setCursorAt).toHaveBeenCalledWith(h.blockMap.get('p1'), 5)

      // Pointerdown outside custom host UI dismisses & disposes presenter
      document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
      expect(h.plugin.isOpen).toBe(false)
      expect(dispose).toHaveBeenCalledTimes(1)
    } finally {
      h.cleanup()
    }
  })

  it('supports pure headless mode (presenter: false) and onTagClick interception for host sidebars', async () => {
    const clickedLabels: string[] = []
    let interceptClicks = false

    const h = createHarness(
      [
        {id: 'p1', deltas: [{insert: '待办', attributes: {'a:bg': 'r1'}}]},
        {id: 'p2', deltas: [{insert: '结论', attributes: {'a:bg': 'rb'}}]},
      ],
      {
        pluginOptions: {
          presenter: false,
          onTagClick: ctx => {
            clickedLabels.push(ctx.entry.label)
            return interceptClicks
          },
        },
      },
    )

    try {
      const observedStates: BgTagNavigationState[] = []
      const sub = h.plugin.state$.subscribe(s => observedStates.push(s))

      // Host can switch scope & navigate from scratch without any prior DOM click
      h.plugin.setScope('all')
      expect(h.plugin.scope).toBe('all')

      expect(await h.plugin.navigate('next')).toBe(true)
      expect(h.overlays).toHaveLength(0)
      expect(h.plugin.isOpen).toBe(true)
      expect(h.plugin.activeEntry?.label).toBe('待办')
      expect(observedStates.at(-1)).toMatchObject({open: true, scope: 'all', currentIndex: 0, total: 2})

      // Headless mode defaults autoDismiss=false so clicking a host sidebar does not close the session
      document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
      expect(h.plugin.isOpen).toBe(true)

      // Clicking a tag in the doc updates state$ while preserving host scope ('all')
      h.clickBg('p2', 0)
      expect(clickedLabels).toEqual(['结论'])
      expect(h.plugin.activeEntry?.label).toBe('结论')
      expect(h.plugin.scope).toBe('all')

      // When onTagClick returns true, host claims the click and plugin does not alter activeEntry
      interceptClicks = true
      h.clickBg('p1', 0)
      expect(clickedLabels).toEqual(['结论', '待办'])
      expect(h.plugin.activeEntry?.label).toBe('结论')

      h.plugin.close()
      expect(observedStates.at(-1)?.open).toBe(false)
      sub.unsubscribe()
    } finally {
      h.cleanup()
    }
  })
})

describe('BgTagNavigationToolbarComponent (zoneless)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BgTagNavigationToolbarComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents()
  })

  it('renders scope buttons, tabular counter, and prev/next controls and blocks disabled clicks', async () => {
    const fixture = TestBed.createComponent(BgTagNavigationToolbarComponent)
    fixture.componentRef.setInput('scope', 'same-text')
    fixture.componentRef.setInput('label', '风险')
    fixture.componentRef.setInput('currentIndex', 0)
    fixture.componentRef.setInput('total', 1)
    fixture.componentRef.setInput('sameTextCount', 1)
    fixture.componentRef.setInput('allCount', 4)
    await fixture.whenStable()

    const host = fixture.nativeElement as HTMLElement
    expect(host.querySelector('.bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('1 / 1')

    const scopes: string[] = []
    const directions: string[] = []
    fixture.componentInstance.scopeChange.subscribe(value => scopes.push(value))
    fixture.componentInstance.navigate.subscribe(value => directions.push(value))

    const dispatchToolbarMouseDown = (el: HTMLElement, timeStamp: number) => {
      const event = new MouseEvent('mousedown', {bubbles: true, cancelable: true})
      Object.defineProperty(event, 'timeStamp', {value: timeStamp})
      el.dispatchEvent(event)
    }

    // Disabled prev/next should not emit when total <= 1
    const nextItem = host.querySelector('bc-float-toolbar-item[name="next"]') as HTMLElement
    dispatchToolbarMouseDown(nextItem, 200)
    expect(directions).toEqual([])

    // Clicking "全部" emits scopeChange('all')
    const allItem = host.querySelector('bc-float-toolbar-item[value="all"]') as HTMLElement
    dispatchToolbarMouseDown(allItem, 400)
    expect(scopes).toEqual(['all'])

    // Update inputs to multi-match state and click next
    fixture.componentRef.setInput('scope', 'all')
    fixture.componentRef.setInput('currentIndex', 1)
    fixture.componentRef.setInput('total', 4)
    await fixture.whenStable()

    expect(host.querySelector('.bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('2 / 4')

    dispatchToolbarMouseDown(nextItem, 600)
    expect(directions).toEqual(['next'])
  })
})

describe('BgTagNavigationPlugin real BlockCraftDoc integration (zoneless)', () => {
  let doc: BlockCraftDoc | undefined
  let host: HTMLElement | undefined

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {provide: DOC_MESSAGE_SERVICE_TOKEN, useValue: {error: vi.fn(), warn: vi.fn(), success: vi.fn()}},
        {provide: DOC_FILE_SERVICE_TOKEN, useValue: {isLocalObjectURL: () => false, getFileByObjectURL: () => undefined}},
        {provide: DOC_LINK_PREVIEWER_SERVICE_TOKEN, useValue: {query: async () => ({})}},
        {provide: DOC_ADAPTER_SERVICE_TOKEN, useValue: {supportedAdapters: [], getAdapter: () => undefined}},
      ],
    })
  })

  afterEach(() => {
    doc?.destroy()
    doc?.yDoc.destroy()
    doc = undefined
    host?.remove()
    host = undefined
    TestBed.resetTestingModule()
  })

  async function settle(turns = 8): Promise<void> {
    for (let i = 0; i < turns; i++) {
      await Promise.resolve()
    }
    await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)))
  }

  function mousedownToolbarItem(el: HTMLElement, timeStamp: number): void {
    const event = new MouseEvent('mousedown', {bubbles: true, cancelable: true})
    Object.defineProperty(event, 'timeStamp', {value: timeStamp})
    el.dispatchEvent(event)
  }

  it('opens real CDK overlay, jumps across same-text and all tags, creates real FakeRange highlight, and works in readonly mode without opening FloatTextToolbar', async () => {
    const plugin = new BgTagNavigationPlugin({highlightDurationMs: 2000})
    const linkPlugin = new InlineLinkExtension(vi.fn())
    const textToolbar = new FloatTextToolbarPlugin()
    const schemas = new SchemaManager([RootBlockSchema, ParagraphBlockSchema])

    doc = new BlockCraftDoc({
      docId: 'bg-tag-real-doc',
      yDoc: new Y.Doc({gc: false}),
      schemas,
      injector: TestBed.inject(Injector),
      readonly: false,
      plugins: [textToolbar, linkPlugin, plugin],
      virtualization: {enabled: false},
      logger: {info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn()} as any,
    })

    const p1 = ParagraphBlockSchema.createSnapshot([
      {insert: '前文 '},
      {insert: '风', attributes: {'a:bg': 'r1', 'a:bold': true}},
      {insert: '险', attributes: {'a:bg': 'r1'}},
      {insert: ' '},
      {insert: '链接标签', attributes: {'a:bg': 'r1', 'a:link': 'https://example.com'}},
    ])
    const p2 = ParagraphBlockSchema.createSnapshot([
      {insert: '中间 '},
      {insert: '结论', attributes: {'a:bg': 'rb'}},
    ])
    const p3 = ParagraphBlockSchema.createSnapshot([
      {insert: '底部 '},
      {insert: '风险', attributes: {'a:bg': 'rb'}},
    ])

    host = document.createElement('div')
    host.style.cssText = 'width: 600px; height: 400px; overflow: auto;'
    document.body.appendChild(host)
    doc.initBySnapshot(RootBlockSchema.createSnapshot('bg-tag-real-doc', [p1, p2, p3]), host)
    await settle()

    // Click the second half ("险") of the split-formatted "风险" tag in p1
    const p1Block = doc.getBlockById(p1.id)
    const bgElements = Array.from(p1Block.hostElement.querySelectorAll<HTMLElement>(`${INLINE_ELEMENT_TAG}[bg]`))
    expect(bgElements.length).toBe(3)
    const secondHalfText = bgElements[1].querySelector<HTMLElement>(INLINE_TEXT_NODE_TAG)!
    secondHalfText.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1}))
    await settle()

    const toolbarEl = document.querySelector<HTMLElement>('bc-bg-tag-navigation-toolbar')
    expect(toolbarEl).toBeTruthy()
    expect(toolbarEl!.querySelector('.bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('1 / 2')
    expect(plugin.activeEntry?.label).toBe('风险')
    expect(plugin.activeEntry?.length).toBe(2)

    // Click "下一个" -> jumps to p3:风险, moves collapsed caret to p3 offset 5, and mounts real FakeRange
    mousedownToolbarItem(toolbarEl!.querySelector('bc-float-toolbar-item[name="next"]')!, 300)
    await settle()

    const toolbarAfterJump = document.querySelector<HTMLElement>('bc-bg-tag-navigation-toolbar')
    expect(toolbarAfterJump).toBe(toolbarEl)
    expect(toolbarAfterJump!.querySelector('.bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('2 / 2')
    expect(plugin.activeEntry?.blockId).toBe(p3.id)
    expect(doc.selection.value?.collapsed).toBe(true)
    expect(doc.selection.value?.firstBlockId).toBe(p3.id)
    expect(doc.selection.value?.start.type === 'text' ? doc.selection.value.start.offset : -1).toBe(5)
    expect(doc.getBlockById(p3.id).hostElement.querySelector('.blockcraft-cursor.bc-bg-tag-jump-highlight')).toBeTruthy()
    expect(document.querySelector('div.float-text-toolbar')).toBeNull()

    // Switch scope to "全部" -> 4 total tags (p1:风险, p1:链接标签, p2:结论, p3:风险)
    mousedownToolbarItem(toolbarAfterJump!.querySelector('bc-float-toolbar-item[value="all"]')!, 600)
    await settle()
    expect(toolbarAfterJump!.querySelector('.bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('4 / 4')

    // Click "上一个" -> jumps to p2:结论 and switches collapsed caret to p2 offset 5
    mousedownToolbarItem(toolbarAfterJump!.querySelector('bc-float-toolbar-item[name="prev"]')!, 900)
    await settle()
    expect(plugin.activeEntry?.blockId).toBe(p2.id)
    expect(plugin.activeEntry?.label).toBe('结论')
    expect(doc.selection.value?.collapsed).toBe(true)
    expect(doc.selection.value?.firstBlockId).toBe(p2.id)
    expect(doc.selection.value?.start.type === 'text' ? doc.selection.value.start.offset : -1).toBe(5)
    expect(document.querySelector('bc-bg-tag-navigation-toolbar .bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('3 / 4')

    // Toggle readonly mode -> overlay remains usable and clicking tags still opens & navigates
    doc.toggleReadonly(true)
    await settle()
    expect(plugin.isOpen).toBe(true)

    // Close via outside pointerdown, then reopen by clicking in readonly mode
    document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))
    await settle()
    expect(plugin.isOpen).toBe(false)
    expect(document.querySelector('bc-bg-tag-navigation-toolbar')).toBeNull()

    const p3BgText = doc.getBlockById(p3.id).hostElement.querySelector<HTMLElement>(`${INLINE_ELEMENT_TAG}[bg] ${INLINE_TEXT_NODE_TAG}`)!
    p3BgText.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1}))
    await settle()
    expect(plugin.isOpen).toBe(true)
    expect(document.querySelector('bc-bg-tag-navigation-toolbar .bc-bg-tag-nav__counter')?.textContent?.trim()).toBe('2 / 2')
  })
})
