type GraphemeSegmenter = {
  segment(value: string): Iterable<{index: number; segment: string}>
}

let cachedGraphemeSegmenter: GraphemeSegmenter | null | undefined

function getGraphemeSegmenter(): GraphemeSegmenter | null {
  if (cachedGraphemeSegmenter !== undefined) return cachedGraphemeSegmenter
  const Segmenter = (
    Intl as typeof Intl & {
      Segmenter?: new (...args: any[]) => GraphemeSegmenter
    }
  ).Segmenter
  cachedGraphemeSegmenter = Segmenter
    ? new Segmenter(undefined, {granularity: 'grapheme'})
    : null
  return cachedGraphemeSegmenter
}

/**
 * Fast UAX #29 check for printable ASCII and BMP CJK Unified Ideographs that
 * never form multi-code-unit grapheme clusters when adjacent to one another.
 *
 * @internal
 */
export function isStandaloneBmpGraphemeUnit(codeUnit: number): boolean {
  return (codeUnit >= 0x0020 && codeUnit <= 0x007e)
    || (codeUnit >= 0x4e00 && codeUnit <= 0x9fff)
}

/**
 * Return UTF-16 offsets at grapheme boundaries. The fallback protects the
 * clusters most likely to be corrupted by a layout split (surrogate pairs,
 * combining marks, variation selectors, emoji modifiers and ZWJ chains).
 *
 * @internal
 */
export function graphemeBoundaries(text: string): number[] {
  const boundaries = [0]
  const segmenter = getGraphemeSegmenter()
  if (segmenter) {
    for (const part of segmenter.segment(text)) {
      const end = part.index + part.segment.length
      if (end > boundaries[boundaries.length - 1]) boundaries.push(end)
    }
    if (boundaries[boundaries.length - 1] !== text.length) {
      boundaries.push(text.length)
    }
    return boundaries
  }

  let offset = 0
  while (offset < text.length) {
    offset += codePointLengthAt(text, offset)
    while (offset < text.length) {
      const cp = text.codePointAt(offset)!
      if (isClusterExtension(cp)) {
        offset += codePointLengthAt(text, offset)
        continue
      }
      if (cp === 0x200d) {
        offset += 1
        if (offset < text.length) offset += codePointLengthAt(text, offset)
        continue
      }
      break
    }
    boundaries.push(offset)
  }
  return boundaries
}

function codePointLengthAt(text: string, offset: number): number {
  return (text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1
}

function isClusterExtension(codePoint: number): boolean {
  return (
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x1ab0 && codePoint <= 0x1aff) ||
    (codePoint >= 0x1dc0 && codePoint <= 0x1dff) ||
    (codePoint >= 0x20d0 && codePoint <= 0x20ff) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f) ||
    (codePoint >= 0xfe20 && codePoint <= 0xfe2f) ||
    (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff) ||
    (codePoint >= 0xe0100 && codePoint <= 0xe01ef)
  )
}
