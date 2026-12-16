import type {IBlockProps} from '@ccc/blockcraft/framework/model'
import {STICKER_PRESETS, getStickerPreset, normalizeStickerColors} from './presets'

export interface StickerBlockProps extends IBlockProps {
  presetId: string
  presetVersion: number
  colors?: Record<string, string>
  rotation?: number
  width?: number | null
  height?: number | null
}

export function createStickerProps(
  presetId: string = STICKER_PRESETS[0].id,
  presetVersion = 1,
  colors?: unknown,
): StickerBlockProps {
  const preset = getStickerPreset(presetId, presetVersion)
  const overrides = preset ? normalizeStickerColors(preset, colors) : {}
  return {
    presetId,
    presetVersion,
    width: preset?.width ?? 160,
    height: preset?.height ?? 160,
    ...(Object.keys(overrides).length ? {colors: overrides} : {}),
  }
}
