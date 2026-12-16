import type {Element} from 'hast'
import {encodeAdapterProps, decodeAdapterProps} from '@ccc/blockcraft/adapters'
import {normalizeParagraphDecoration} from '@ccc/blockcraft/framework/block-std/primitives'
import {BlockHtmlAdapterMatcher} from "@ccc/blockcraft/adapters";
import {HastUtils} from "@ccc/blockcraft/adapters";
import {createParagraphBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {BlockNodeType, type DeltaInsert} from '@ccc/blockcraft/framework/model'
import {generateId} from '@ccc/blockcraft/framework/block-std/primitives'
import {isMediaContainerHtmlNode} from "../../video-block/adapter/html";
import {
  editableTypographyFromHtml,
  editableTypographyToHtmlProperties,
} from '@ccc/blockcraft/adapters';
import type {HtmlAST} from '@ccc/blockcraft/adapters';

function paragraphPropsFromHtml(node: Element) {
  const decoration = normalizeParagraphDecoration(decodeAdapterProps(node.properties?.['dataBcDecoration']))
  return {...editableTypographyFromHtml(node), ...(decoration ? {decoration} : {})}
}

function paragraphPropsToHtml(props: Parameters<typeof editableTypographyToHtmlProperties>[0]) {
  const decoration = normalizeParagraphDecoration(props['decoration'])
  return {
    ...editableTypographyToHtmlProperties(props),
    ...(decoration ? {dataBcDecoration: encodeAdapterProps(decoration)} : {}),
  }
}

const paragraphBlockMatchTags = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'body',
  'div',
  'span',
  'footer',
];

const headingBlockMatchTagsMap: Record<string, number> = {
  h1: 1,
  h2: 1,
  h3: 2,
  h4: 3,
  h5: 4,
  h6: 4,
}

const hasInlineContent = (node: Parameters<typeof HastUtils.hasTextContent>[0]) =>
  HastUtils.hasTextContent(node) || (
    HastUtils.isElement(node) &&
    node.children.some(child => HastUtils.isElement(child) && child.tagName === 'img')
  )

const ignoredContentTags = new Set(['head', 'script', 'style', 'template'])
const resourceTags = new Set(['audio', 'video', 'embed', 'object', 'picture'])
const atomicInlineTags = new Set(['svg', 'math', 'canvas', 'br', 'wbr', 'input', 'textarea', 'select'])
const isBlockMathElement = (node: Element): boolean =>
  node.tagName === 'math' && node.properties?.['display'] === 'block'
const isInlineContentNode = (node: HtmlAST | null | undefined): boolean => {
  if (!node) return false
  if (node.type === 'text') return true
  if (!HastUtils.isElement(node)) return false
  if (ignoredContentTags.has(node.tagName) || resourceTags.has(node.tagName) || isBlockMathElement(node)) {
    return false
  }
  if (!HastUtils.isElementInline(node)) return false
  if (atomicInlineTags.has(node.tagName)) return true
  return hasOnlyInlineChildren(node)
}
const hasOnlyInlineChildren = (node: Element): boolean =>
  node.children.every(child => child.type === 'comment' || isInlineContentNode(child))

export const paragraphBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o =>
    isInlineContentNode(o.node) ||
    (HastUtils.isElement(o.node) && (
      paragraphBlockMatchTags.includes(o.node.tagName) || ignoredContentTags.has(o.node.tagName)
    )),
  fromMatch: o => o.node.flavour === 'paragraph' || o.node.flavour === 'blockquote',
  toBlockSnapshot: {
    enter: (o, context) => {
      const {walkerContext, deltaConverter} = context;
      const currentNode = walkerContext.currentNode()

      if (HastUtils.isElement(o.node) && ignoredContentTags.has(o.node.tagName)) {
        walkerContext.skipAllChildren()
        return
      }

      // Collect unwrapped phrasing content in source order. Explicit paragraphs
      // still consume their own inline tree; list items now visit it only once.
      if (isInlineContentNode(o.node)) {
        // Structural table nodes and media own their child grammar; anonymous
        // paragraphs cannot be inserted directly into these snapshots.
        if (currentNode?.nodeType === BlockNodeType.void ||
          ['table', 'table-row', 'image', 'columns'].includes(currentNode?.flavour)) return
        const deltas = deltaConverter.astToDelta(o.node, {trim: false})
        const layoutWhitespace = o.node.type === 'text' && !o.node.value.trim() && (
          currentNode?.nodeType !== 'editable' ||
          (!currentNode.children.length && /[\n\r]/.test(o.node.value))
        )
        if (!layoutWhitespace && deltas.length) {
          if (currentNode?.nodeType !== 'editable') {
            walkerContext.openNode(createParagraphBlockSnapshot(), 'children')
            walkerContext.setNodeContext('paragraph:implicit', true)
          }
          (walkerContext.currentNode()!.children as DeltaInsert[]).push(...deltas)
        }
        if (walkerContext.getNodeContext('paragraph:implicit') && !isInlineContentNode(o.next)) {
          walkerContext.closeNode()
        }
        walkerContext.skipAllChildren()
        return
      }

      if (!HastUtils.isElement(o.node)) return

      if (currentNode?.nodeType === 'editable' && (o.node.tagName === 'p' || hasOnlyInlineChildren(o.node))) {
        // @ts-ignore
        currentNode?.children.push(...deltaConverter.astToDelta(o.node))
        walkerContext.skipAllChildren()
        return
      }

      switch (o.node.tagName) {
        case 'span':
        case 'body':
        case 'div':
        case 'footer': {
          if (isMediaContainerHtmlNode(o.node)) return;
          if (!hasOnlyInlineChildren(o.node)) return;
          if (o.parent?.node.type === 'element' && !['li', 'p'].includes(o.parent.node.tagName)) {
            const p = createParagraphBlockSnapshot()
            // Body typography belongs to the document root. A fallback
            // paragraph created for direct body text should inherit it rather
            // than persisting the same line-height as a block override.
            if (o.node.tagName !== 'body') {
              Object.assign(p.props, paragraphPropsFromHtml(o.node))
            }
            walkerContext.openNode(p, 'children')
            if (HastUtils.hasTextContent(o.node)) {
              (p.children as DeltaInsert[]).push(...deltaConverter.astToDelta(o.node))
              walkerContext.skipAllChildren()
              walkerContext.closeNode()
            } else {
              walkerContext.setNodeContext('paragraph:owner', o.node)
            }
          }
          break;
        }
        case 'p': {
          if (hasInlineContent(o.node)) {
            const paragraph = createParagraphBlockSnapshot(deltaConverter.astToDelta(o.node))
            Object.assign(paragraph.props, paragraphPropsFromHtml(o.node))
            walkerContext.openNode(paragraph, 'children').closeNode()
            walkerContext.skipAllChildren()
          } else {
            const paragraph = createParagraphBlockSnapshot()
            Object.assign(paragraph.props, paragraphPropsFromHtml(o.node))
            walkerContext.openNode(paragraph, 'children')
            walkerContext.setNodeContext('paragraph:owner', o.node)
          }
          break;
        }
        case 'blockquote': {
          // Process each child element separately to preserve paragraph boundaries
          const bqChildren = HastUtils.isElement(o.node) ? o.node.children : [];
          const deltas: DeltaInsert[] = [];
          for (let i = 0; i < bqChildren.length; i++) {
            if (i > 0 && deltas.length > 0) {
              deltas.push({insert: '\n'});
            }
            deltas.push(...deltaConverter.astToDelta(bqChildren[i]));
          }
          walkerContext.openNode(
            {
              nodeType: BlockNodeType.editable,
              id: generateId(),
              flavour: 'blockquote',
              props: editableTypographyFromHtml(o.node),
              meta: {},
              children: deltas,
            },
            'children'
          ).closeNode()
          walkerContext.skipAllChildren();
        }
          break
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6': {
          walkerContext
            .openNode(
              {
                nodeType: BlockNodeType.editable,
                id: generateId(),
                flavour: 'paragraph',
                props: {
                  heading: headingBlockMatchTagsMap[o.node.tagName],
                  ...paragraphPropsFromHtml(o.node),
                },
                meta: {},
                children: deltaConverter.astToDelta(o.node),
              },
              'children'
            )
            .closeNode();
          walkerContext.skipAllChildren();
          break;
        }
      }

    },
    leave: (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext} = context;

      if (walkerContext.currentNode()?.flavour !== 'paragraph' ||
        walkerContext.getNodeContext('paragraph:owner') !== o.node) {
        return;
      }

      walkerContext.closeNode();

      switch (o.node.tagName) {
        // case 'div': {
        //   if (
        //     o.parent?.node.type === 'element' &&
        //     o.parent.node.tagName !== 'li'
        //   ) {
        //     walkerContext.closeNode();
        //   }
        //   break;
        // }
        // case 'p': {
        //   if (
        //     o.next?.type === 'element' &&
        //     o.next.tagName === 'div'
        //   ) {
        //     // Close the node when leaving div indented
        //     break;
        //   }
        //   walkerContext.closeNode();
        //   break;
        // }
      }

    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const delta = o.node.children as DeltaInsert[]
      const {walkerContext, deltaConverter} = context;
      switch (o.node.flavour) {
        case 'paragraph':
          if (o.node.props['heading']) {
            walkerContext
              .openNode({
                type: 'element',
                tagName: 'h' + o.node.props['heading'],
                properties: paragraphPropsToHtml(o.node.props),
                children: deltaConverter.deltaToAST(delta),
              }, 'children')
              .closeNode()
          } else {
            walkerContext
              .openNode(
                {
                  type: 'element',
                  tagName: 'p',
                  properties: paragraphPropsToHtml(o.node.props),
                  children: deltaConverter.deltaToAST(delta),
                },
                'children'
              )
              .closeNode()
          }
          break;
        case 'blockquote':
          walkerContext.openNode({
            type: 'element',
            tagName: 'blockquote',
            properties: editableTypographyToHtmlProperties(o.node.props),
            children: [
              {
                type: 'element',
                tagName: 'p',
                properties: {},
                children: deltaConverter.deltaToAST(delta),
              }
            ],
          }, 'children').closeNode()
          break;
      }
    },
  },
};
