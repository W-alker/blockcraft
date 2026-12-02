import type {InlineImageData, InlineImageWrapSide} from '../../../embeds';

export type InlineWrapLayoutValue = 'wrap-left' | 'wrap-right';

export const INLINE_IMAGE_WRAP_LEFT_LAYOUT_OPTION = {
  value: 'wrap-left',
  label: '左环绕',
  icon: 'bc_fuwenben-qianruzuo',
} as const;

export const INLINE_IMAGE_WRAP_RIGHT_LAYOUT_OPTION = {
  value: 'wrap-right',
  label: '右环绕',
  icon: 'bc_fuwenben-qianruyou',
} as const;

export const INLINE_IMAGE_WRAP_LAYOUT_OPTIONS = [
  INLINE_IMAGE_WRAP_LEFT_LAYOUT_OPTION,
  INLINE_IMAGE_WRAP_RIGHT_LAYOUT_OPTION,
] as const;

export function isInlineWrapLayoutValue(
  value: unknown,
): value is InlineWrapLayoutValue | 'wrap' {
  return value === 'wrap-left' || value === 'wrap-right' || value === 'wrap';
}

export function resolveInlineWrapToolbarLayout(
  data: {
    wrap?: boolean;
    side?: InlineImageData['side'];
    x?: number;
  } | null | undefined,
): 'inline' | InlineWrapLayoutValue {
  if (!data?.wrap) return 'inline';
  if (data.side === 'left') return 'wrap-right';
  if (data.side === 'right') return 'wrap-left';
  return (data.x ?? 0) >= 0.5 ? 'wrap-right' : 'wrap-left';
}

export function snapInlineWrapLayoutByCenter(
  itemCenterX: number,
  containerLeft: number,
  containerWidth: number,
): InlineWrapLayoutValue {
  if (!(containerWidth > 0) || !Number.isFinite(itemCenterX)) {
    return 'wrap-left';
  }
  return itemCenterX >= containerLeft + containerWidth / 2
    ? 'wrap-right'
    : 'wrap-left';
}

export function wrapAttributesForLayoutValue(
  value: InlineWrapLayoutValue,
  gap?: number,
): {
  wrap: true;
  side: Exclude<InlineImageWrapSide, 'auto'>;
  x: number;
  gap?: number;
} {
  const isRightFloat = value === 'wrap-right';
  return {
    wrap: true,
    side: isRightFloat ? 'left' : 'right',
    x: isRightFloat ? 1 : 0,
    ...(gap === undefined ? {} : {gap}),
  };
}
