import type {IInlineNodeAttrs} from '../types';
import {normalizeObjectPaint, objectPaintCssBackground, objectPaintTextColor, type ObjectPaint} from '../block/object-format/object-format';

/** Internal bridge: one immutable Y.Text attribute owns a run's character fill. */
export function readInlineTextFill(value: unknown): ObjectPaint | null {
  if (typeof value !== 'string') return null;
  try {
    const input = JSON.parse(value);
    if (!input || !['none', 'solid', 'linear-gradient'].includes(input.type)) return null;
    return normalizeObjectPaint(input);
  } catch { return null; }
}

export function applyInlineTextFill(element: HTMLElement, attrs: IInlineNodeAttrs): void {
  if (!('t:fill' in attrs)) return;
  const fill = readInlineTextFill(attrs['t:fill']);
  const hadFill = element.hasAttribute('data-bc-text-fill');
  if (fill) element.setAttribute('data-bc-text-fill', JSON.stringify(fill));
  else element.removeAttribute('data-bc-text-fill');
  if (!fill && !hadFill) return;
  const color = attrs['s:color'];
  if (fill && typeof color === 'string' && color) element.setAttribute('data-bc-text-fill-color', color);
  else element.removeAttribute('data-bc-text-fill-color');
  element.style.color = typeof color === 'string' && color ? color : fill ? objectPaintTextColor(fill) : '';
  const glyph = element.querySelector<HTMLElement>('c-text');
  if (!glyph) return;
  if (fill) {
    glyph.style.webkitTextFillColor = 'currentColor';
    glyph.style.backgroundImage = typeof color === 'string' && color ? 'none' : objectPaintCssBackground(fill) || 'none';
    glyph.style.backgroundClip = 'text';
    glyph.style.setProperty('-webkit-background-clip', 'text');
  } else {
    for (const key of ['-webkit-text-fill-color', 'background-image', 'background-clip', '-webkit-background-clip']) glyph.style.removeProperty(key);
  }
}
