import {
  BlockNodeType,
  type IBlockSchemaOptions,
  type IBlockSnapshot,
  type NoEditableBlockNative,
} from '../../framework'
import {StickerBlockComponent} from './sticker.block'
import {
  createStickerBlockSnapshot,
  type StickerBlockProps,
} from '@ccc/blockcraft/snapshot-viewer/specs'

export * from './presets'
export {
  createStickerProps,
  type StickerBlockProps,
} from '@ccc/blockcraft/snapshot-viewer/specs'
export {StickerBlockComponent} from './sticker.block'

export interface StickerBlockModel extends NoEditableBlockNative {
  flavour: 'sticker'
  nodeType: BlockNodeType.void
  props: StickerBlockProps
}

export const StickerBlockSchema: IBlockSchemaOptions<StickerBlockModel> = {
  flavour: 'sticker',
  nodeType: BlockNodeType.void,
  component: StickerBlockComponent,
  createSnapshot: (presetId?: string, colors?: unknown, presetVersion = 1) =>
    createStickerBlockSnapshot(presetId, colors, presetVersion) as IBlockSnapshot<StickerBlockModel['props'], StickerBlockModel['meta']>,
  metadata: {
    version: 1,
    label: '贴纸',
    description: '从内置图形中选择贴纸，并分别调整颜色',
    icon: 'bc_icon bc_tiezhi',
    objectDrag: 'body',
    placement: {modes: ['relative', 'absolute']},
  },
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      sticker: StickerBlockComponent
    }

    interface IBlockCreateParameters {
      sticker: [string?, unknown?, number?]
    }
  }
}
