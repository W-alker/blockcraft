import {parseBlockPosition, storeBlockPosition} from '@ccc/blockcraft/framework/block-std/primitives'
import {normalizeTextBoxSnapshotProps, findTextBoxArtworkBySrc, resolveTextBoxArtworkSrc, textBoxArtworkRef, TEXT_BOX_OBJECT_FORMAT_CAPABILITY, createTextBoxBlockSnapshot, type TextBoxBlockProps} from '@ccc/blockcraft/snapshot-viewer/specs'
import {createParagraphBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {type BlockSnapshot} from '@ccc/blockcraft/framework/model'
import {type BlockPosition} from '@ccc/blockcraft/framework/block-std/primitives'
import {HastUtils} from '@ccc/blockcraft/adapters'
import type {BlockHtmlAdapterMatcher} from '@ccc/blockcraft/adapters'
import {numberProperty, stringProperty} from '@ccc/blockcraft/framework/block-std/primitives'
import {objectFormatPropsFromHtml, objectFormatPropsToHtml} from '@ccc/blockcraft/framework/block-std/primitives'

const TEXT_BOX_CHILD_FLAVOURS = new Set([
  'paragraph',
  'bullet',
  'ordered',
  'todo',
  'blockquote',
])

export const textBoxBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o =>
    HastUtils.isElement(o.node) &&
    o.node.tagName === 'figure' &&
    o.node.properties?.['dataBcBlock'] === 'text-box',
  fromMatch: o => o.node.flavour === 'text-box',
  toBlockSnapshot: {
    enter: (o, context) => {
      if (!HastUtils.isElement(o.node)) return
      const props = normalizeTextBoxSnapshotProps({
        ...objectFormatPropsFromHtml(o.node),
        ...placementFromHtml(o.node),
        ...artworkFromHtml(o.node),
      } as Partial<TextBoxBlockProps>)
      const snapshot = createTextBoxBlockSnapshot('', props)
      snapshot.children = []
      context.walkerContext
        .openNode(snapshot, 'children')
        .setNodeContext('text-box:owner', snapshot.id)
    },
    leave: (_, context) => {
      if (context.walkerContext.getNodeContext('text-box:owner') == null) return
      const snapshot = context.walkerContext.currentNode() as
        (BlockSnapshot & {children: BlockSnapshot[]}) | undefined
      if (snapshot?.flavour !== 'text-box') return
      snapshot.children = snapshot.children.filter(child =>
        TEXT_BOX_CHILD_FLAVOURS.has(child.flavour),
      )
      if (!snapshot.children.length) {
        context.walkerContext
          .openNode(createParagraphBlockSnapshot())
          .closeNode()
      }
      context.walkerContext.closeNode()
    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const stored = normalizeTextBoxSnapshotProps(o.node.props as Partial<TextBoxBlockProps>)
      const formatAttributes = objectFormatPropsToHtml(stored, TEXT_BOX_OBJECT_FORMAT_CAPABILITY)
      if (stored.rotation == null) delete formatAttributes['dataBcObjectRotation']
      context.walkerContext.openNode({
        type: 'element',
        tagName: 'figure',
        properties: {
          dataBcBlock: 'text-box',
          ...formatAttributes,
          ...(stored.artwork && resolveTextBoxArtworkSrc(stored.artwork)
            ? {dataBcObjectArtwork: resolveTextBoxArtworkSrc(stored.artwork)!}
            : {}),
          ...placementToHtml(stored.position, stored.placementLayer),
        },
        children: [],
      }, 'children')
    },
    leave: (_, context) => {
      context.walkerContext.closeNode()
    },
  },
}

function artworkFromHtml(
  node: Parameters<typeof stringProperty>[0],
): Pick<TextBoxBlockProps, 'artwork'> {
  const source = stringProperty(node, 'dataBcObjectArtwork')
  const artwork = findTextBoxArtworkBySrc(source)
  return artwork ? {artwork: textBoxArtworkRef(artwork.id)} : {}
}

function placementFromHtml(
  node: Parameters<typeof numberProperty>[0],
): Pick<TextBoxBlockProps, 'position' | 'placementLayer'> {
  const mode = stringProperty(node, 'dataTextBoxPlacementMode')
  if (mode !== 'absolute') return {}
  return {
    position: storeBlockPosition({
      x: numberProperty(node, 'dataTextBoxPlacementX') ?? 0,
      y: numberProperty(node, 'dataTextBoxPlacementY') ?? 0,
    }),
    ...(stringProperty(node, 'dataTextBoxPlacementLayer') === 'under'
      ? {placementLayer: 'under' as const}
      : {}),
  }
}

function placementToHtml(
  storedPosition: string | null | undefined,
  layer: TextBoxBlockProps['placementLayer'],
) {
  const position = parseBlockPosition(storedPosition)
  if (!position) return {}
  return {
    dataTextBoxPlacementMode: 'absolute',
    dataTextBoxPlacementX: position.x,
    dataTextBoxPlacementY: position.y,
    dataTextBoxPlacementLayer: layer === 'under' ? 'under' : 'over',
  }
}
