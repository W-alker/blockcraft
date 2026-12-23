import {
  INLINE_TYPOGRAPHY_ATTRS, inlineTypographyCssProperty, inlineTypographyDatasetKey,
  isTypographyFontFamilyId, normalizeInlineFontScale, normalizeInlineLetterSpacing,
  resolveParagraphSpecialIndent, resolveTypographyFontFamily, normalizeFontSizePixels, inlineFontSizeCss,
  type TypographyFontFamilyId,
} from './core';

/** Apply one compact typography attribute to a live or readonly inline shell. */
export const applyInlineTypographyAttribute = (
  element: HTMLElement,
  key: string,
  value: unknown,
): boolean => {
  const property = inlineTypographyCssProperty(key);
  const datasetKey = inlineTypographyDatasetKey(key);
  if (!property || !datasetKey) return false;

  let normalized: TypographyFontFamilyId | number | null = null;
  let cssValue: string | null = null;
  if (key === INLINE_TYPOGRAPHY_ATTRS.fontFamily) {
    normalized = isTypographyFontFamilyId(value) ? value : null;
    cssValue = normalized ? resolveTypographyFontFamily(normalized) : null;
  } else if (key === INLINE_TYPOGRAPHY_ATTRS.fontSize) {
    normalized = normalizeFontSizePixels(value);
    cssValue = normalized === null ? null : `${normalized}px`;
  } else if (key === INLINE_TYPOGRAPHY_ATTRS.fontScale) {
    normalized = normalizeInlineFontScale(value);
    cssValue = normalized === null ? null : `${normalized}em`;
  } else {
    normalized = normalizeInlineLetterSpacing(value);
    cssValue = normalized === null ? null : `${normalized}em`;
  }

  if (normalized === null || cssValue === null) {
    delete element.dataset[datasetKey];
    element.style.removeProperty(property);
  } else {
    element.dataset[datasetKey] = `${normalized}`;
    element.style.setProperty(property, cssValue);
  }
  if (key === INLINE_TYPOGRAPHY_ATTRS.fontScale || key === INLINE_TYPOGRAPHY_ATTRS.fontSize) {
    const size = inlineFontSizeCss(element.dataset['bcPx'], element.dataset['bcFs']);
    if (size === null) element.style.removeProperty('font-size');
    else element.style.setProperty('font-size', size);
  }
  return true;
};

/** Project mutually exclusive first-line / hanging indent onto a live or readonly editable text container. */
export const projectParagraphSpecialIndent = (
  element: HTMLElement,
  props: Readonly<Record<string, unknown>> | null | undefined,
  flavour?: string | null,
): void => {
  const indent = resolveParagraphSpecialIndent(props, flavour);
  if (indent.mode === 'hanging') {
    element.style.textIndent = `-${indent.amount}em`;
    element.style.setProperty('--bc-hanging-indent', `${indent.amount}em`);
    element.dataset['bcHangingIndent'] = '';
    return;
  }
  if (indent.mode === 'first-line') {
    element.style.textIndent = `${indent.amount}em`;
  } else {
    element.style.removeProperty('text-indent');
  }
  element.style.removeProperty('--bc-hanging-indent');
  element.style.removeProperty('--_bc-hanging-first-line-indent');
  delete element.dataset['bcHangingIndent'];
  delete element.dataset['bcHangingFirstLineFloat'];
};
