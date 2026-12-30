export type ImageCropInsets = {
  /** Top inset ratio in `[0, 1)`. */
  t: number;
  /** Right inset ratio in `[0, 1)`. */
  r: number;
  /** Bottom inset ratio in `[0, 1)`. */
  b: number;
  /** Left inset ratio in `[0, 1)`. */
  l: number;
};

export interface CroppedImgCss {
  width: string;
  height: string;
  left: string;
  top: string;
}

export const ZERO_IMAGE_CROP: Readonly<ImageCropInsets> = Object.freeze({ t: 0, r: 0, b: 0, l: 0 });
export const MIN_CROP_SPAN_RATIO = 0.05;
const CROP_EPSILON = 0.001;

export function clampImageCropUnit(value: number, min = 0, max = 1): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function roundImageCropInset(value: number): number {
  return Math.round(clampImageCropUnit(value, 0, 1) * 10000) / 10000;
}

export function normalizeImageCrop(value: unknown): ImageCropInsets | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const t = roundImageCropInset(typeof raw['t'] === 'number' ? raw['t'] : 0);
  const r = roundImageCropInset(typeof raw['r'] === 'number' ? raw['r'] : 0);
  const b = roundImageCropInset(typeof raw['b'] === 'number' ? raw['b'] : 0);
  const l = roundImageCropInset(typeof raw['l'] === 'number' ? raw['l'] : 0);
  if (1 - l - r < MIN_CROP_SPAN_RATIO || 1 - t - b < MIN_CROP_SPAN_RATIO) return null;
  if (t < CROP_EPSILON && r < CROP_EPSILON && b < CROP_EPSILON && l < CROP_EPSILON) return null;
  return { t, r, b, l };
}

export function isImageCropped(value: unknown): boolean {
  return normalizeImageCrop(value) !== null;
}

export function areImageCropsEqual(a: unknown, b: unknown): boolean {
  const na = normalizeImageCrop(a);
  const nb = normalizeImageCrop(b);
  if (!na || !nb) return na === nb;
  return (
    Math.abs(na.t - nb.t) < CROP_EPSILON &&
    Math.abs(na.r - nb.r) < CROP_EPSILON &&
    Math.abs(na.b - nb.b) < CROP_EPSILON &&
    Math.abs(na.l - nb.l) < CROP_EPSILON
  );
}

export function computeCroppedImgCss(value: unknown): CroppedImgCss | null {
  const crop = normalizeImageCrop(value);
  if (!crop) return null;
  const spanW = 1 - crop.l - crop.r;
  const spanH = 1 - crop.t - crop.b;
  const pct = (ratio: number) => `${Math.round(ratio * 1000000) / 10000}%`;
  return {
    width: pct(1 / spanW),
    height: pct(1 / spanH),
    left: pct(-crop.l / spanW),
    top: pct(-crop.t / spanH),
  };
}
