import {BlockHtmlAdapterMatcher} from "@ccc/blockcraft/adapters";
import {HastUtils} from "@ccc/blockcraft/adapters";
import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {generateId} from '@ccc/blockcraft/framework/block-std/primitives'
import {expandSparseRowsToTableSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {createTableCellBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {createParagraphBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import type {Element} from 'hast';

// Parse source hints once during import, without mounting DOM or measuring layout.
function columnWidth(node: Element, tableWidth?: number): number | undefined {
  let value = node.properties['width']
  let important = false
  for (const declaration of String(node.properties['style'] ?? '').split(';')) {
    const match = /^\s*width\s*:\s*(.*?)\s*(!important)?\s*$/i.exec(declaration)
    if (match && (!important || match[2])) {
      value = match[1]
      important = !!match[2]
    }
  }
  const match = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*(px|pt|pc|in|cm|mm|%)?\s*$/i.exec(String(value ?? ''))
  if (!match) return undefined
  const unit = (match[2] ?? 'px').toLowerCase()
  const factors: Record<string, number> = {px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4}
  const width = Number(match[1]) * (unit === '%' ? (tableWidth ?? NaN) / 100 : factors[unit])
  return Number.isFinite(width) && width > 0 ? width : undefined
}

function tableColumnWidths(table: Element, columnCount: number): number[] | undefined {
  const widths = Array<number>(columnCount).fill(120)
  const tableWidth = columnWidth(table)
  let index = 0
  let hasWidth = false
  const append = (node: Element, fallback?: number) => {
    const width = columnWidth(node, tableWidth) ?? fallback
    const span = Number(node.properties['span'] ?? 1)
    const count = Math.min(columnCount - index, Number.isSafeInteger(span) && span > 0 ? span : 1)
    for (let i = 0; i < count; i++, index++) {
      if (width !== undefined) {
        widths[index] = width
        hasWidth = true
      }
    }
  }
  for (const group of HastUtils.getElementChildren(table)) {
    if (group.tagName !== 'colgroup' || index >= columnCount) continue
    const columns = HastUtils.getElementChildren(group).filter(node => node.tagName === 'col')
    if (!columns.length) append(group)
    else {
      const fallback = columnWidth(group, tableWidth)
      for (const col of columns) {
        if (index >= columnCount) break
        append(col, fallback)
      }
    }
  }
  return hasWidth ? widths : undefined
}

const createHiddenCell = (): BlockSnapshot => {
  const cellSnapshot = createTableCellBlockSnapshot()
  cellSnapshot.props['display'] = 'none'
  cellSnapshot.children = []
  return cellSnapshot
}

export const tableBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o => HastUtils.isElement(o.node) && o.node.tagName === 'table',
  fromMatch: o => o.node.flavour === 'table',
  toBlockSnapshot: {
    enter: async (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext} = context;
      walkerContext.openNode(
        {
          id: generateId(),
          nodeType: BlockNodeType.block,
          flavour: 'table',
          props: {},
          meta: {},
          children: [],
        },
        'children'
      )
    },
    leave: async (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext} = context;

      const currentNode = walkerContext.currentNode()!
      expandSparseRowsToTableSnapshot(currentNode, {
        defaultColWidth: 120,
        createEmptyParagraph: () => createParagraphBlockSnapshot(),
        createEmptyCell: () => createTableCellBlockSnapshot(),
        createHiddenCell,
        preserveRowHeight: false,
      })

      const colCount = ((currentNode.children[0] as BlockSnapshot | undefined)?.children?.length) ?? 0
      const widths = tableColumnWidths(o.node, colCount)
      const mode = o.node.properties['dataBcTableColumnSizing']
      currentNode.props['colWidths'] = widths ?? Array(colCount).fill(120)
      if (mode === 'auto' || (mode !== 'fixed' && !widths)) currentNode.props['columnSizing'] = 'auto'

      walkerContext.closeNode();
    }
  },
  fromBlockSnapshot: {
    enter: async (o, context) => {
      const {walkerContext} = context;
      const auto = o.node.props['columnSizing'] === 'auto'
      const widths = o.node.props['colWidths']
      const colgroup: Element[] = !auto && Array.isArray(widths) ? [{
        type: 'element', tagName: 'colgroup', properties: {},
        children: widths.map(width => ({
          type: 'element', tagName: 'col', children: [],
          properties: {width: typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : 120},
        })),
      }] : []

      walkerContext
        .openNode(
          {
            type: 'element',
            tagName: 'table',
            properties: auto ? {
              dataBcTableColumnSizing: 'auto',
              style: 'table-layout:auto;width:100%',
            } : {dataBcTableColumnSizing: 'fixed'},
            children: [
              ...colgroup,
              {
                type: 'element',
                tagName: 'tbody',
                properties: {},
                children: [],
              }
            ],
          },
          'children'
        )
    },
    leave: async (o, context) => {
      if (o.node.flavour !== 'table') return
      const {walkerContext} = context;
      walkerContext.closeNode();
    }
  },
};

export const tableRowBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o => HastUtils.isElement(o.node) && o.node.tagName === 'tr',
  fromMatch: o => o.node.flavour === 'table-row',
  toBlockSnapshot: {
    enter: async (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext} = context;
      walkerContext.openNode(
        {
          id: generateId(),
          nodeType: BlockNodeType.block,
          flavour: 'table-row',
          props: {},
          meta: {},
          children: [],
        }
      )
    },
    leave: async (o, context) => {
      const {walkerContext} = context;
      if (!HastUtils.isElement(o.node) || walkerContext.currentNode()?.flavour !== 'table-row') {
        return;
      }
      walkerContext.closeNode();
    }
  },
  fromBlockSnapshot: {
    enter: async (o, context) => {
      const {walkerContext} = context;

      walkerContext
        .openNode(
          {
            type: 'element',
            tagName: 'tr',
            properties: {},
            children: [],
          },
          'children'
        )
    },
    leave: async (o, context) => {
      if (o.node.flavour !== 'table-row') return
      const {walkerContext} = context;
      walkerContext.closeNode();
    }
  },
};

export const tableCellBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o => HastUtils.isElement(o.node) && (o.node.tagName === 'td' || o.node.tagName === 'th'),
  fromMatch: o => o.node.flavour === 'table-cell',
  toBlockSnapshot: {
    enter: async (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext, deltaConverter} = context;

      const cellObj = {
        id: generateId(),
        nodeType: BlockNodeType.block,
        flavour: 'table-cell',
        props: {},
        meta: {},
        children: [],
      } as BlockSnapshot
      if (o.node.properties["colSpan"]) {
        const colspan = typeof o.node.properties["colSpan"] === 'number' ? o.node.properties["colSpan"] : Number(o.node.properties["colSpan"])
        if (colspan > 1) cellObj.props['colspan'] = colspan
      }
      if (o.node.properties["rowSpan"]) {
        const rowspan = typeof o.node.properties["rowSpan"] === 'number' ? o.node.properties["rowSpan"] : Number(o.node.properties["rowSpan"])
        if (rowspan > 1) cellObj.props['rowspan'] = rowspan
      }

      walkerContext.openNode(cellObj, 'children')

      // Only skip traversal after consuming the entire cell. Mixed content must
      // keep its block children and the direct text on either side of them.
      if (o.node.children.length && o.node.children.every(child =>
        child.type === 'text' || child.type === 'comment' ||
        (HastUtils.isElement(child) && HastUtils.isElementInline(child))
      )) {
        walkerContext.openNode(createParagraphBlockSnapshot(deltaConverter.astToDelta(o.node))).closeNode()
        walkerContext.skipAllChildren()
        walkerContext.closeNode()
      }
    },
    leave: async (o, context) => {
      const {walkerContext} = context;
      const currentNode = walkerContext.currentNode()
      if (!HastUtils.isElement(o.node) || currentNode?.flavour !== 'table-cell') {
        return;
      }
      if (!currentNode?.children.length) {
        walkerContext.openNode(createParagraphBlockSnapshot()).closeNode()
      }
      walkerContext.closeNode();
    }
  },
  fromBlockSnapshot: {
    enter: async (o, context) => {
      const {walkerContext} = context;

      if (o.node.props['display'] === 'none') {
        walkerContext.skipAllChildren()
        return
      }

      const properties: Record<string, unknown> = {}
      const colspan = Number(o.node.props['colspan'] ?? 1)
      const rowspan = Number(o.node.props['rowspan'] ?? 1)
      if (Number.isInteger(colspan) && colspan > 1) properties['colSpan'] = colspan
      if (Number.isInteger(rowspan) && rowspan > 1) properties['rowSpan'] = rowspan

      walkerContext.openNode(
        {
          type: 'element',
          tagName: 'td',
          properties: properties as any,
          children: [],
        },
        'children'
      )
    },
    leave: async (o, context) => {
      if (o.node.flavour !== 'table-cell' || o.node.props['display'] === 'none') return
      const {walkerContext} = context;
      walkerContext.closeNode();
    }
  },
};
