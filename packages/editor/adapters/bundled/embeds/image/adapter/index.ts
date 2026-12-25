import type {InlineEmbedAdapterContribution} from '@ccc/blockcraft/adapters'
import {
  decodeAdapterProps,
  PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG,
} from '@ccc/blockcraft/adapters'
import type {
  HtmlASTToDeltaMatcher,
  InlineDeltaToHtmlAdapterMatcher,
} from '@ccc/blockcraft/adapters'
import type {
  InlineDeltaToMarkdownAdapterMatcher,
  MarkdownASTToDeltaMatcher,
} from '@ccc/blockcraft/adapters'
import type {MarkdownAST} from '@ccc/blockcraft/adapters'
import {type DeltaInsertEmbed} from '@ccc/blockcraft/framework/model'
import {createInlineImageDelta, INLINE_IMAGE_EMBED_KEY, inlineImageEmbedConverter, type InlineImageWrapSide, readInlineImageDelta} from '@ccc/blockcraft/snapshot-viewer/specs'

const INLINE_IMAGE_DIRECTIVE = 'bc-image'

type InlineImageDirective = MarkdownAST & {
  type: 'textDirective'
  name: typeof INLINE_IMAGE_DIRECTIVE
  attributes?: Record<string, string | null | undefined> | null
  children: MarkdownAST[]
}

const isInlineImageDirective = (
  ast: MarkdownAST,
): ast is InlineImageDirective => ast.type === 'textDirective' &&
  (ast as InlineImageDirective).name === INLINE_IMAGE_DIRECTIVE

const inlineImageAlt = (delta: DeltaInsertEmbed): string => {
  const alt = delta.attributes?.['alt']
  return typeof alt === 'string' && alt.trim()
    ? alt.slice(0, 256)
    : ''
}

const decodeInlineImageDirective = (
  directive: InlineImageDirective,
): DeltaInsertEmbed[] => {
  const decoded = decodeAdapterProps(directive.attributes?.['payload'])
  const src = decoded['src']
  if (typeof src !== 'string' || !src) return []
  const rawAttributes = decoded['attributes']
  const attributes = rawAttributes && typeof rawAttributes === 'object' &&
      !Array.isArray(rawAttributes)
    ? {...rawAttributes as Record<string, unknown>}
    : undefined
  return [{
    insert: {[INLINE_IMAGE_EMBED_KEY]: src},
    ...(attributes && Object.keys(attributes).length ? {attributes} : {}),
  } as DeltaInsertEmbed]
}

export const imageDeltaToHtmlAdapterMatcher: InlineDeltaToHtmlAdapterMatcher = {
  name: 'inline-image',
  match: delta => !!delta.insert
    && typeof delta.insert === 'object'
    && INLINE_IMAGE_EMBED_KEY in delta.insert,
  toAST: delta => {
    const {src, width, height, wrap, side, x, gap} =
      readInlineImageDelta(delta as DeltaInsertEmbed)
    return {
      type: 'element',
      tagName: 'img',
      properties: {
        className: ['bc-inline-image'],
        src,
        alt: '',
        ...(width === undefined ? {} : {width}),
        ...(height === undefined ? {} : {height}),
        ...(wrap ? {
          dataBcWrap: 'square',
          dataBcWrapSide: side,
          dataBcWrapX: x,
          ...(gap === undefined ? {} : {dataBcWrapGap: gap}),
        } : {}),
      },
      children: [],
    }
  },
}

export const htmlImageToDeltaMatcher: HtmlASTToDeltaMatcher = {
  name: 'inline-image',
  match: ast => ast.type === 'element' && ast.tagName === 'img',
  toDelta: (ast, context) => {
    if (ast.type !== 'element') return []
    const wrapSide = ast.properties?.['dataBcWrapSide']
    const delta = createInlineImageDelta(
      ast.properties?.['src'],
      ast.properties?.['width'] ?? ast.properties?.['dataWidth'],
      ast.properties?.['height'] ?? ast.properties?.['dataHeight'],
      ast.properties?.['dataBcWrap'] === 'square' ? {
        wrap: true,
        side: typeof wrapSide === 'string'
          ? wrapSide as InlineImageWrapSide
          : undefined,
        x: Number(ast.properties?.['dataBcWrapX']),
        gap: Number(ast.properties?.['dataBcWrapGap']),
      } : undefined,
    )
    if (!delta) return []
    if (
      context.configs?.get(PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG) === '1'
      && typeof ast.properties?.['alt'] === 'string'
      && ast.properties['alt'].trim()
    ) {
      delta.attributes = {...delta.attributes, alt: ast.properties['alt'].trim()}
    }
    return [delta]
  },
}

export const imageDeltaToMarkdownAdapterMatcher:
  InlineDeltaToMarkdownAdapterMatcher = {
    name: 'inline-image',
    match: delta => !!delta.insert
      && typeof delta.insert === 'object'
      && INLINE_IMAGE_EMBED_KEY in delta.insert,
    toAST: delta => {
      const embed = delta as DeltaInsertEmbed
      return {
        type: 'image',
        url: readInlineImageDelta(embed).src,
        alt: inlineImageAlt(embed),
      }
    },
  }

export const markdownImageToDeltaMatcher: MarkdownASTToDeltaMatcher = {
  name: 'inline-image',
  match: ast => ast.type === 'image' || isInlineImageDirective(ast),
  toDelta: (ast, context) => {
    if (isInlineImageDirective(ast)) {
      return decodeInlineImageDirective(ast)
    }
    if (!('url' in ast)) return []
    const delta = createInlineImageDelta(ast.url)
    if (!delta) return []
    if (
      context.configs?.get(PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG) === '1'
      && 'alt' in ast
      && typeof ast.alt === 'string'
      && ast.alt.trim()
    ) {
      delta.attributes = {...delta.attributes, alt: ast.alt.trim()}
    }
    return [delta]
  },
}

export const imageEmbedAdapters: InlineEmbedAdapterContribution = {
  key: INLINE_IMAGE_EMBED_KEY,
  createDomConverter: () => inlineImageEmbedConverter,
  html: {
    deltaToAst: [imageDeltaToHtmlAdapterMatcher],
    astToDelta: [htmlImageToDeltaMatcher],
  },
  markdown: {
    deltaToAst: [imageDeltaToMarkdownAdapterMatcher],
    astToDelta: [markdownImageToDeltaMatcher],
  },
}
