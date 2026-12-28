import {BlockNodeType, type DeltaInsert} from '@ccc/blockcraft/framework/model'
import {
  type BgTagModelReader,
  collectBgTags,
  collectBlockBgTags,
  filterBgTagsByScope,
  findBgTagAtOffset,
  findBgTagIndex,
  relocateBgTagEntry,
  stepBgTagIndex,
} from './bg-tag-index'

describe('bg-tag-index', () => {
  describe('collectBlockBgTags', () => {
    it('merges contiguous fragments with identical a:bg and s:background even when text formatting varies', () => {
      const deltas: DeltaInsert[] = [
        {insert: '前缀 '},
        {insert: '重', attributes: {'a:bg': 'r1', 'a:bold': true}},
        {insert: '点', attributes: {'a:bg': 'r1', 's:color': '#ffffff'}},
        {insert: ' 后缀'},
      ]

      const tags = collectBlockBgTags('p1', deltas)

      expect(tags).toEqual([
        {
          blockId: 'p1',
          index: 3,
          length: 2,
          text: '重点',
          label: '重点',
          bg: 'r1',
          background: null,
        },
      ])
    })

    it('splits adjacent tags when a:bg type or s:background color changes', () => {
      const deltas: DeltaInsert[] = [
        {insert: '甲', attributes: {'a:bg': 'r1', 's:background': '#ffcccc'}},
        {insert: '乙', attributes: {'a:bg': 'r1', 's:background': '#cce5ff'}},
        {insert: '丙', attributes: {'a:bg': 'rb', 's:background': '#cce5ff'}},
      ]

      const tags = collectBlockBgTags('p1', deltas)

      expect(tags.map(t => ({label: t.label, index: t.index, length: t.length, bg: t.bg, background: t.background}))).toEqual([
        {label: '甲', index: 0, length: 1, bg: 'r1', background: '#ffcccc'},
        {label: '乙', index: 1, length: 1, bg: 'r1', background: '#cce5ff'},
        {label: '丙', index: 2, length: 1, bg: 'rb', background: '#cce5ff'},
      ])
    })

    it('splits across soft newlines and inline embeds while preserving exact UTF-16 offsets', () => {
      const deltas: DeltaInsert[] = [
        {insert: '第一行\n第二行', attributes: {'a:bg': 'r1'}},
        {insert: {mention: 'Alice'}, attributes: {'a:bg': 'r1'}},
        {insert: '  待确认 ', attributes: {'a:bg': 'rb'}},
        {insert: '   ', attributes: {'a:bg': 'r1'}},
      ]

      const tags = collectBlockBgTags('p1', deltas)

      expect(tags).toEqual([
        {blockId: 'p1', index: 0, length: 3, text: '第一行', label: '第一行', bg: 'r1', background: null},
        {blockId: 'p1', index: 4, length: 3, text: '第二行', label: '第二行', bg: 'r1', background: null},
        {blockId: 'p1', index: 8, length: 6, text: '  待确认 ', label: '待确认', bg: 'rb', background: null},
      ])
    })
  })

  describe('collectBgTags', () => {
    it('scans nested blocks in document order and skips hidden merged table cells', () => {
      const children = new Map<string, string[]>([
        ['root', ['p1', 'table1', 'callout1']],
        ['table1', ['row1']],
        ['row1', ['cell-visible', 'cell-hidden']],
        ['cell-visible', ['p-cell-1']],
        ['cell-hidden', ['p-cell-hidden']],
        ['callout1', ['p2']],
      ])
      const nodeTypes = new Map<string, BlockNodeType>([
        ['root', BlockNodeType.root],
        ['p1', BlockNodeType.editable],
        ['table1', BlockNodeType.block],
        ['row1', BlockNodeType.block],
        ['cell-visible', BlockNodeType.block],
        ['cell-hidden', BlockNodeType.block],
        ['p-cell-1', BlockNodeType.editable],
        ['p-cell-hidden', BlockNodeType.editable],
        ['callout1', BlockNodeType.block],
        ['p2', BlockNodeType.editable],
      ])
      const flavours = new Map<string, string>([
        ['cell-visible', 'table-cell'],
        ['cell-hidden', 'table-cell'],
      ])
      const deltas = new Map<string, DeltaInsert[]>([
        ['p1', [{insert: '风险', attributes: {'a:bg': 'r1'}}]],
        ['p-cell-1', [{insert: '结论', attributes: {'a:bg': 'rb'}}]],
        ['p-cell-hidden', [{insert: '风险', attributes: {'a:bg': 'r1'}}]],
        ['p2', [{insert: '风险', attributes: {'a:bg': 'rb'}}]],
      ])

      const doc: BgTagModelReader = {
        rootId: 'root',
        model: {
          getChildrenIds: id => children.get(id) ?? [],
          getNodeType: id => nodeTypes.get(id),
          getFlavour: id => flavours.get(id),
          getPrimitiveProp: (id, key) => (id === 'cell-hidden' && key === 'display' ? 'none' : undefined),
          getTextDeltas: id => deltas.get(id),
        },
      }

      const tags = collectBgTags(doc)

      expect(tags.map(t => `${t.blockId}:${t.label}:${t.bg}`)).toEqual([
        'p1:风险:r1',
        'p-cell-1:结论:rb',
        'p2:风险:rb',
      ])
    })
  })

  describe('lookup, scope filtering, stepping, and relocation', () => {
    const entries = [
      ...collectBlockBgTags('p1', [
        {insert: '风险', attributes: {'a:bg': 'r1'}},
        {insert: ' 和 '},
        {insert: '结论', attributes: {'a:bg': 'rb'}},
      ]),
      ...collectBlockBgTags('p2', [
        {insert: '风险', attributes: {'a:bg': 'rb'}},
      ]),
    ]

    it('finds the tag containing a given block offset', () => {
      expect(findBgTagAtOffset(entries, 'p1', 0)?.label).toBe('风险')
      expect(findBgTagAtOffset(entries, 'p1', 1)?.label).toBe('风险')
      expect(findBgTagAtOffset(entries, 'p1', 2)).toBeNull()
      expect(findBgTagAtOffset(entries, 'p1', 5)?.label).toBe('结论')
    })

    it('filters by same-text regardless of graphic style and wraps circularly', () => {
      const sameText = filterBgTagsByScope(entries, 'same-text', '风险')
      expect(sameText.map(e => `${e.blockId}:${e.bg}`)).toEqual(['p1:r1', 'p2:rb'])

      const all = filterBgTagsByScope(entries, 'all', '风险')
      expect(all).toHaveLength(3)

      expect(stepBgTagIndex(0, 2, 'prev')).toBe(1)
      expect(stepBgTagIndex(1, 2, 'next')).toBe(0)
      expect(stepBgTagIndex(0, 1, 'next')).toBe(0)
      expect(stepBgTagIndex(0, 0, 'next')).toBe(-1)
      expect(findBgTagIndex(all, entries[2])).toBe(2)
    })

    it('relocates an active tag across offset shifts in the same block and drops deleted tags', () => {
      const prev = collectBlockBgTags('p1', [
        {insert: '风险', attributes: {'a:bg': 'r1'}},
        {insert: ' '},
        {insert: '风险', attributes: {'a:bg': 'r1'}},
      ])
      const shifted = collectBlockBgTags('p1', [
        {insert: '新增前缀'},
        {insert: '风险', attributes: {'a:bg': 'r1'}},
        {insert: ' '},
        {insert: '风险', attributes: {'a:bg': 'r1'}},
      ])
      const deletedSecond = collectBlockBgTags('p1', [
        {insert: '风险', attributes: {'a:bg': 'r1'}},
        {insert: ' 普通文本'},
      ])

      const relocated = relocateBgTagEntry(prev, shifted, prev[1])
      expect(relocated?.index).toBe(7)
      expect(relocateBgTagEntry(prev, deletedSecond, prev[1])).toBeNull()
    })
  })
})
