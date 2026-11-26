import {ScrollBlot} from '../blot'
import {InlinePositionMapper} from '../position/inline-position-mapper'
import {InlineFragmentProjection} from './inline-fragment-layout'
import {
  InlinePaginationProjection,
  type InlinePaginationGap,
} from './inline-pagination-projection'

describe('inline pagination layout width', () => {
  for (const projectionType of ['text', 'float'] as const) {
    for (const presentation of [
      {name: 'plain', style: '', boxWidth: 0, scale: 1},
      {name: 'content box with zoom', style: 'padding:2px 3px;border:1px solid;zoom:1.25', boxWidth: 8, scale: 1.25},
      {name: 'border box with transform', style: 'box-sizing:border-box;padding:2px 3px;border:1px solid;transform:scale(0.8);transform-origin:top left', boxWidth: 8, scale: 0.8},
    ]) {
      it(`preserves fractional ${presentation.name} width for ${projectionType} pagination`, () => {
        const host = document.createElement('div')
        const container = document.createElement('div')
        container.style.cssText = [
          'width:800px',
          'font:17.13px/24px monospace',
          'white-space:break-spaces',
          'word-break:break-all',
          presentation.style,
        ].join(';')
        host.appendChild(container)
        document.body.appendChild(host)
        const scroll = new ScrollBlot(container, new Map())
        const text = 'W'.repeat(1000)
        scroll.build([{insert: text}])
        const mapper = new InlinePositionMapper()
        mapper.setScrollBlot(scroll)
        const rectAt = (offset: number): DOMRect => mapper
          .modelRangeToClientRects(container, offset, offset + 1)
          .filter(rect => rect.width > 0.01)
          .pop()!
        const projection = projectionType === 'text'
          ? new InlinePaginationProjection(scroll)
          : new InlineFragmentProjection(scroll)

        try {
          // Put a full line just above an integer pixel boundary. Rounding its
          // width down would push the final glyph onto the following line.
          const lineWidth = Array.from({length: 24}, (_, index) =>
            mapper.modelRangeToDomRange(container, 0, index + 8)
              .getBoundingClientRect().width / presentation.scale,
          ).find(width => width % 1 > 0.05 && width % 1 < 0.35)!
          expect(lineWidth).toBeDefined()
          const cssWidth = lineWidth + 0.05
            + (presentation.style.includes('border-box') ? presentation.boxWidth : 0)
          container.style.setProperty('width', `${cssWidth}px`, 'important')
          const originalWidth = container.style.width
          const naturalWidth = container.getBoundingClientRect().width
          const firstTop = rectAt(0).top
          const offset = Array.from({length: 40}, (_, index) => index + 1)
            .find(index => rectAt(index).top > firstTop + 1)!
          expect(offset).toBeDefined()
          const before = rectAt(offset - 1)
          const continuation = rectAt(offset)
          const gaps: InlinePaginationGap[] = [{
            offset,
            height: 120,
            backdropOffset: 80,
            backdropHeight: 20,
          }]

          const applied = projection instanceof InlinePaginationProjection
            ? projection.apply(gaps)
            : projection.apply([], gaps)

          expect(applied).toBeTrue()
          expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 2)
          expect(rectAt(offset - 1).top).toBeCloseTo(before.top, 1)
          expect(rectAt(offset - 1).left).toBeCloseTo(before.left, 1)
          expect(rectAt(offset).left).toBeCloseTo(continuation.left, 1)
          expect(rectAt(offset).top).toBeGreaterThan(continuation.top + 100 * presentation.scale)
          expect(scroll.textLength).toBe(text.length)
          expect(scroll.leaves.map(leaf => leaf.domNode.textContent).join('')).toBe(text)

          projection.revoke()
          expect(container.style.width).toBe(originalWidth)
          expect(container.style.getPropertyPriority('width')).toBe('important')
          expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 2)
          expect(rectAt(offset).top).toBeCloseTo(continuation.top, 1)
          expect(scroll.leaves.length).toBe(1)
        } finally {
          projection.revoke()
          host.remove()
        }
      })
    }
  }
})

describe('inline pagination flow geometry', () => {
  for (const scenario of [
    {name: 'soft wrap', height: 120},
    {name: 'short gap', height: 10},
    {name: 'hard break', height: 120},
    {name: 'paragraph start', height: 120},
    {name: 'paragraph end', height: 120},
    {name: 'justified wrap', height: 120},
  ]) {
    it(`keeps canonical line geometry for ${scenario.name}`, () => {
      const container = document.createElement('div')
      container.style.cssText = 'width:180px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all'
      if (scenario.name === 'justified wrap') container.style.textAlign = 'justify'
      if (scenario.name === 'paragraph start') container.style.textIndent = '32px'
      document.body.appendChild(container)
      const scroll = new ScrollBlot(container, new Map())
      const text = scenario.name === 'hard break' ? 'abcd\nefghijklmnopqrstuv' : 'alpha beta gamma delta epsilon zeta eta theta'.repeat(4)
      scroll.build([{insert: text}])
      const mapper = new InlinePositionMapper()
      mapper.setScrollBlot(scroll)
      const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
        .filter(rect => rect.width > 0.01).pop()!
      const firstTop = rectAt(0).top
      const offset = scenario.name === 'paragraph start' ? 0
        : scenario.name === 'paragraph end' ? text.length
        : scenario.name === 'hard break' ? 5
        : Array.from({length: text.length - 1}, (_, index) => index + 1)
          .find(index => rectAt(index).top > firstTop + 1)!
      const previous = offset > 0 ? rectAt(offset - 1) : undefined
      const next = offset < text.length ? rectAt(offset) : undefined
      const height = container.getBoundingClientRect().height
      const projection = new InlinePaginationProjection(scroll)
      try {
        expect(projection.apply([{offset, height: scenario.height, backdropOffset: 0, backdropHeight: 0}])).toBeTrue()
        if (previous) {
          expect(rectAt(offset - 1).top).toBeCloseTo(previous.top, 1)
          expect(rectAt(offset - 1).right).toBeCloseTo(previous.right, 1)
        }
        if (next) {
          expect(rectAt(offset).top).toBeCloseTo(next.top + scenario.height, 1)
          expect(rectAt(offset).left).toBeCloseTo(next.left, 1)
        }
        expect(container.getBoundingClientRect().height).toBeCloseTo(height + scenario.height, 1)
      } finally {
        projection.revoke()
        container.remove()
      }
    })
  }
})
