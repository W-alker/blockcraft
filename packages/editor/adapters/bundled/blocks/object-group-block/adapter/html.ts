import {parseBlockPosition, storeBlockPosition} from '@ccc/blockcraft/framework/block-std/primitives'
import {createObjectGroupBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {normalizeBlockObjectGroupProps, type BlockObjectGroupProps} from '@ccc/blockcraft/framework/block-std/primitives'
import {type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {type BlockPosition} from '@ccc/blockcraft/framework/block-std/primitives'
import {HastUtils} from '@ccc/blockcraft/adapters'
import type {BlockHtmlAdapterMatcher} from '@ccc/blockcraft/adapters'
import {numberProperty, stringProperty} from '@ccc/blockcraft/framework/block-std/primitives'

export const objectGroupBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o =>
    HastUtils.isElement(o.node) &&
    o.node.tagName === 'figure' &&
    o.node.properties?.['dataBcBlock'] === 'object-group',
  fromMatch: o => o.node.flavour === 'object-group',
  toBlockSnapshot: {
    enter: (o, context) => {
      if (!HastUtils.isElement(o.node)) return
      const snapshot = createObjectGroupBlockSnapshot({
        width: numberProperty(o.node, 'dataObjectGroupWidth'),
        height: numberProperty(o.node, 'dataObjectGroupHeight'),
      })
      snapshot.props = {
        ...snapshot.props,
        ...placementFromHtml(o.node),
      }
      snapshot.children = []
      context.walkerContext.openNode(snapshot, 'children')
    },
    leave: (_, context) => {
      const snapshot = context.walkerContext.currentNode() as
        (BlockSnapshot & {children: BlockSnapshot[]}) | undefined
      if (snapshot?.flavour !== 'object-group') return
      snapshot.children = snapshot.children.filter(child =>
        child.flavour !== 'root' &&
        child.flavour !== 'placement-layout' &&
        child.flavour !== 'object-group',
      )
      context.walkerContext.closeNode()
    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const props = normalizeBlockObjectGroupProps(
        o.node.props as Partial<BlockObjectGroupProps>,
      )
      const position = o.node.props['position'] as string | undefined
      context.walkerContext.openNode({
        type: 'element',
        tagName: 'figure',
        properties: {
          dataBcBlock: 'object-group',
          dataObjectGroupWidth: props.width,
          dataObjectGroupHeight: props.height,
          ...placementToHtml(
            position,
            o.node.props['placementLayer'] === 'under' ? 'under' : undefined,
          ),
          style: `position: relative; width: ${props.width}px; height: ${props.height}px;`,
        },
        children: [],
      }, 'children')
    },
    leave: (_, context) => {
      context.walkerContext.closeNode()
    },
  },
}

function placementFromHtml(
  node: Parameters<typeof numberProperty>[0],
): Pick<BlockObjectGroupProps, 'position' | 'placementLayer'> {
  if (stringProperty(node, 'dataObjectGroupPlacementMode') !== 'absolute') {
    return {}
  }
  return {
    position: storeBlockPosition({
      x: numberProperty(node, 'dataObjectGroupPlacementX') ?? 0,
      y: numberProperty(node, 'dataObjectGroupPlacementY') ?? 0,
    }),
    ...(stringProperty(node, 'dataObjectGroupPlacementLayer') === 'under'
      ? {placementLayer: 'under' as const}
      : {}),
  }
}

function placementToHtml(
  storedPosition: string | undefined,
  layer: 'under' | undefined,
) {
  const position = parseBlockPosition(storedPosition)
  if (!position) return {}
  return {
    dataObjectGroupPlacementMode: 'absolute',
    dataObjectGroupPlacementX: position.x,
    dataObjectGroupPlacementY: position.y,
    dataObjectGroupPlacementLayer: layer === 'under' ? 'under' : 'over',
  }
}
