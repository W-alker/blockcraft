/** Screen pixels -> this editor's SVG viewBox, including inherited CSS zoom.
 * Firefox's getScreenCTM can omit CSS zoom from its linear terms while keeping
 * the translated origin in screen pixels. Calibrate the basis against the SVG
 * viewport's actual bounds; retain the matrix's rotation/skew rather than using
 * the axis-aligned rectangle as the local coordinate system.
 * Both shape editor overlays fill a borderless viewport with aspect ratio none.
 */
export function shapeEditorClientPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): {x: number; y: number} | null {
  const matrix = svg.getScreenCTM()
  if (!matrix) return null
  const box = svg.viewBox.baseVal
  const rect = svg.getBoundingClientRect()
  const projectedWidth = Math.abs(matrix.a * box.width) + Math.abs(matrix.c * box.height)
  const projectedHeight = Math.abs(matrix.b * box.width) + Math.abs(matrix.d * box.height)
  if (box.width <= 0 || box.height <= 0 || rect.width <= 0 || rect.height <= 0 ||
    projectedWidth <= 0 || projectedHeight <= 0) return null

  const scaleX = rect.width / projectedWidth
  const scaleY = rect.height / projectedHeight
  const a = matrix.a * scaleX, b = matrix.b * scaleY
  const c = matrix.c * scaleX, d = matrix.d * scaleY
  const determinant = a * d - b * c
  if (!Number.isFinite(determinant) || determinant === 0) return null
  const left = rect.left - Math.min(0, a * box.width) - Math.min(0, c * box.height)
  const top = rect.top - Math.min(0, b * box.width) - Math.min(0, d * box.height)
  const dx = clientX - left, dy = clientY - top
  const x = box.x + (d * dx - c * dy) / determinant
  const y = box.y + (a * dy - b * dx) / determinant
  return Number.isFinite(x) && Number.isFinite(y) ? {x, y} : null
}
