import {normalizeImageCrop, normalizeShapeRotation, type ImageCropInsets} from '@ccc/blockcraft/snapshot-viewer/specs'
import {parseBlockPosition, storeBlockPosition} from '@ccc/blockcraft/framework/block-std/primitives'
import {BlockHtmlAdapterMatcher} from "@ccc/blockcraft/adapters";
import {HastUtils} from "@ccc/blockcraft/adapters";
import {createImageBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {createCaptionBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import type {Element} from 'hast';
import type {HtmlAST} from '@ccc/blockcraft/adapters';
import {
  decodeAdapterProps,
  IMPORT_ALT_META_KEY,
  PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG,
} from '@ccc/blockcraft/adapters';
import {imageSourceFromAdapter} from './source';

const toPositiveNumber = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

const parseHtmlImageCrop = (value: unknown): ImageCropInsets | null => {
  if (typeof value !== 'string') return normalizeImageCrop(value);
  const parts = value.split(',').map(part => part.trim());
  if (parts.length !== 4 || parts.some(part => !part)) return null;
  const nums = parts.map(Number);
  return nums.every(Number.isFinite)
    ? normalizeImageCrop({t: nums[0], r: nums[1], b: nums[2], l: nums[3]})
    : null;
};

const isImageFigure = (node: HtmlAST | undefined): boolean =>
  !!node && node.type === 'element' &&
  node.tagName === 'figure' &&
  node.children.some(child =>
    child.type === 'element' && child.tagName === 'img'
  );

const imageFromFigure = (figure: Element): Element | undefined =>
  figure.children.find(child =>
    child.type === 'element' && child.tagName === 'img'
  ) as Element | undefined;

export const imageBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  priority: 100,
  consumes: true,
  toMatch: o => {
    if (isImageFigure(o.node)) return true;
    if (!HastUtils.isElement(o.node)) return false;
    if (o.node.tagName === 'figcaption') {
      return isImageFigure(o.parent?.node);
    }
    return o.node.tagName === 'img' && !isImageFigure(o.parent?.node);
  },
  fromMatch: o => o.node.flavour === 'image',
  toBlockSnapshot: {
    enter: (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const {walkerContext, deltaConverter} = context;

      if (
        o.node.tagName === 'figcaption' &&
        isImageFigure(o.parent?.node)
      ) {
        const caption = createCaptionBlockSnapshot(
          deltaConverter.astToDelta(o.node),
        );
        const props = decodeAdapterProps(
          o.node.properties?.['dataBcProps'] ??
          o.node.properties?.['data-bc-props'],
        );
        caption.props = {
          ...caption.props,
          ...props,
        } as typeof caption.props;
        walkerContext.openNode(caption, 'children').closeNode();
        walkerContext.skipAllChildren();
        return;
      }

      const curNode = walkerContext.currentNode()
      if (curNode?.nodeType === 'editable' || curNode?.nodeType === 'void') {
        walkerContext.closeNode();
      }

      const figure = isImageFigure(o.node) ? o.node as Element : null;
      const image = figure ? imageFromFigure(figure) : o.node;
      if (!image || image.tagName !== 'img') return;
      const preserveLocalSchemes = context.configs?.get(PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG) === '1';
      const imageURL = imageSourceFromAdapter(image?.properties["src"], {preserveLocalSchemes});

      if (!imageURL) {
        if (figure) walkerContext.skipAllChildren();
        return;
      }

      const width = image.properties['width'] || image.properties['dataWidth']
      const height = image.properties['height'] || image.properties['dataHeight']
      const wr =
        toPositiveNumber(image.properties['dataBcWr']) ??
        toPositiveNumber(image.properties['data-bc-wr']) ??
        toPositiveNumber(figure?.properties?.['dataBcWr']) ??
        toPositiveNumber(figure?.properties?.['data-bc-wr']);
      const ar =
        toPositiveNumber(image.properties['dataBcAr']) ??
        toPositiveNumber(image.properties['data-bc-ar']) ??
        toPositiveNumber(figure?.properties?.['dataBcAr']) ??
        toPositiveNumber(figure?.properties?.['data-bc-ar']);

      // Keep adapter traversal deterministic and side-effect free. The mounted
      // Image Block owns browser loading, placeholder state, retry and any
      // host-specific post-insert resource workflow.
      const snapshot = wr !== undefined
        ? createImageBlockSnapshot(imageURL)
        : createImageBlockSnapshot(
            imageURL,
            toPositiveNumber(width),
            toPositiveNumber(height),
          );
      if (wr !== undefined) {
        snapshot.props = {
          ...snapshot.props,
          wr,
          ...(ar !== undefined ? {ar} : {}),
        };
      }
      const rotation = normalizeShapeRotation(image.properties['dataBcImageRotation'] ?? image.properties['data-bc-image-rotation']);
      if (rotation) snapshot.props = {...snapshot.props, rotation};
      const placementSource = figure?.properties?.['dataImagePlacementMode']
        ? figure
        : image;
      if (image.properties['dataBcImageFit'] === 'fill') {
        snapshot.props = {...snapshot.props, fit: 'fill'};
      }
      const crop = parseHtmlImageCrop(
        image.properties['dataBcImageCrop'] ??
        image.properties['data-bc-image-crop'] ??
        figure?.properties?.['dataBcImageCrop'] ??
        figure?.properties?.['data-bc-image-crop'],
      );
      if (crop) {
        snapshot.props = {...snapshot.props, crop};
      }
      if (placementSource.properties?.['dataImagePlacementMode'] === 'absolute') {
        const toFinite = (value: unknown): number => {
          const parsed = typeof value === 'number' ? value : Number(value);
          return Number.isFinite(parsed) ? parsed : 0;
        };
        snapshot.props = {
          ...snapshot.props,
          position: storeBlockPosition({
            x: toFinite(placementSource.properties['dataImagePlacementX']),
            y: toFinite(placementSource.properties['dataImagePlacementY']),
          }),
          ...(placementSource.properties['dataImagePlacementLayer'] === 'under'
            ? {placementLayer: 'under' as const}
            : {}),
        };
      }
      if (preserveLocalSchemes && typeof image.properties['alt'] === 'string' && image.properties['alt'].trim()) {
        snapshot.meta = {...snapshot.meta, [IMPORT_ALT_META_KEY]: image.properties['alt'].trim()};
      }
      walkerContext.openNode(snapshot, 'children');
      if (figure) {
        walkerContext.setNodeContext('image-html:opened', true);
      } else {
        walkerContext.closeNode();
        walkerContext.skipAllChildren();
      }
    },
    leave: (o, context) => {
      if (
        isImageFigure(o.node) &&
        context.walkerContext.getNodeContext('image-html:opened')
      ) {
        context.walkerContext.closeNode();
      }
    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const {walkerContext} = context;

      const wr = toPositiveNumber(o.node.props['wr']);
      const ar = toPositiveNumber(o.node.props['ar']);
      const width = toPositiveNumber(o.node.props['width']);
      const height = toPositiveNumber(o.node.props['height']);
      const sizeProperties = wr !== undefined
        ? {
            dataBcWr: wr,
            ...(ar !== undefined ? {dataBcAr: ar} : {}),
            style: [
              `width: ${wr}%`,
              ...(ar !== undefined ? [`aspect-ratio: ${ar}`] : []),
            ].join('; ') + ';',
          }
        : {
            ...(width !== undefined ? {width} : {}),
            ...(height !== undefined ? {height} : {}),
          };
      const rotation = normalizeShapeRotation(o.node.props['rotation']);
      const crop = normalizeImageCrop(o.node.props['crop']);
      const imageStyle = `${'style' in sizeProperties ? sizeProperties.style : ''}${o.node.props['fit'] === 'fill' ? 'object-fit:fill;' : ''}${rotation ? `transform:rotate(${rotation}deg);` : ''}`;
      const position = parseBlockPosition(o.node.props['position'])

      walkerContext
        .openNode(
          {
            type: 'element',
            tagName: 'figure',
            properties: {
              dataBcBlock: 'image',
              ...(position ? {
                dataImagePlacementMode: 'absolute',
                dataImagePlacementX: position.x ?? 0,
                dataImagePlacementY: position.y ?? 0,
                dataImagePlacementLayer:
                  o.node.props['placementLayer'] === 'under' ? 'under' : 'over',
              } : {}),
            },
            children: [{
              type: 'element',
              tagName: 'img',
              properties: {
                src: o.node.props['src'] as string,
                ...sizeProperties,
                ...(o.node.props['fit'] === 'fill' ? {
                  dataBcImageFit: 'fill',
                } : {}),
                ...(crop ? {
                  dataBcImageCrop: `${crop.t},${crop.r},${crop.b},${crop.l}`,
                } : {}),
                ...(rotation ? {dataBcImageRotation: rotation} : {}),
                ...(imageStyle ? {style: imageStyle} : {}),
              },
              children: [],
            }],
          },
          'children'
        )
        .setNodeContext('image-html:opened', true);
    },
    leave: (_, context) => {
      if (context.walkerContext.getNodeContext('image-html:opened')) {
        context.walkerContext.closeNode();
      }
    },
  },
};
