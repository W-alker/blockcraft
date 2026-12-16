import {decodeAdapterProps} from '@ccc/blockcraft/adapters'
import {normalizeRegionBorders} from '@ccc/blockcraft/snapshot-viewer/specs'
import {normalizeRenderUnitBlockProps, createRenderUnitBlockSnapshot, type RenderUnitBlockProps} from '@ccc/blockcraft/snapshot-viewer/specs'
import {HastUtils} from '@ccc/blockcraft/adapters'
import type {BlockHtmlAdapterMatcher} from '@ccc/blockcraft/adapters'
import {blockSurfacePropsFromHtml, blockSurfacePropsToHtml, stringProperty, numberProperty} from '@ccc/blockcraft/framework/block-std/primitives'

/** Surface-preserving HTML envelope for the opt-in render-unit contract. */
export const renderUnitBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o =>
    HastUtils.isElement(o.node) &&
    o.node.tagName === 'section' &&
    o.node.properties?.['dataBcBlock'] === 'render-unit',
  fromMatch: o => o.node.flavour === 'render-unit',
  toBlockSnapshot: {
    enter: (o, context) => {
      if (!HastUtils.isElement(o.node)) return
      const rawProps: Partial<RenderUnitBlockProps> = {
        ...blockSurfacePropsFromHtml(o.node),
        border: stringProperty(o.node, 'dataBcBorder'),
        borders: normalizeRegionBorders(o.node.properties?.['dataBcBorders'])
          ?? normalizeRegionBorders(decodeAdapterProps(o.node.properties?.['dataBcBorders'])),
        borderTop: stringProperty(o.node, 'dataBcBorderTop'),
        borderRight: stringProperty(o.node, 'dataBcBorderRight'),
        borderBottom: stringProperty(o.node, 'dataBcBorderBottom'),
        borderLeft: stringProperty(o.node, 'dataBcBorderLeft'),
        backColor: stringProperty(o.node, 'dataBcBackColor'),
        backOpacity: numberProperty(o.node, 'dataBcBackOpacity'),
        borderColor: stringProperty(o.node, 'dataBcBorderColor'),
        textFamily: stringProperty(o.node, 'dataBcTextFamily'),
        textFont: stringProperty(o.node, 'dataBcTextFont'),
        textSpacing: stringProperty(o.node, 'dataBcTextSpacing'),
        textFill: stringProperty(o.node, 'dataBcTextFill'),
        wr: numberProperty(o.node, 'dataBcWr'),
        ar: numberProperty(o.node, 'dataBcAr'),
        width: numberProperty(o.node, 'dataBcWidth'),
        height: numberProperty(o.node, 'dataBcHeight'),
      }
      context.walkerContext.openNode(
        createRenderUnitBlockSnapshot({}, rawProps),
        'children',
      )
    },
    leave: (_, context) => {
      context.walkerContext.closeNode()
    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const props = normalizeRenderUnitBlockProps(
        o.node.props as Record<string, unknown>,
      )
      context.walkerContext.openNode({
        type: 'element',
        tagName: 'section',
        properties: {
          dataBcBlock: 'render-unit',
          dataBcBorder: props.border,
          dataBcBorderTop: props.borderTop,
          dataBcBorderRight: props.borderRight,
          dataBcBorderBottom: props.borderBottom,
          dataBcBorderLeft: props.borderLeft,
          dataBcBackColor: props.backColor,
          dataBcBackOpacity: props.backOpacity,
          dataBcBorderColor: props.borderColor,
          dataBcTextFamily: props.textFamily,
          dataBcTextFont: props.textFont,
          dataBcTextSpacing: props.textSpacing,
          dataBcTextFill: props.textFill,
          dataBcWr: props.wr,
          dataBcAr: props.ar,
          dataBcWidth: props.width,
          dataBcHeight: props.height,
          ...blockSurfacePropsToHtml(props),
        },
        children: [],
      }, 'children')
    },
    leave: (_, context) => {
      context.walkerContext.closeNode()
    },
  },
}
