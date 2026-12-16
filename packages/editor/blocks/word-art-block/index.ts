import {
  BlockNodeType,
  type IBlockSchemaOptions,
  type IBlockSnapshot,
  EditableBlockNative,
} from '../../framework'
import {
  createWordArtBlockSnapshot,
  type WordArtCreateText,
} from '@ccc/blockcraft/snapshot-viewer/specs'
import {WordArtBlockComponent} from './word-art.block'
import {
  normalizeWordArtProps,
  WORD_ART_OBJECT_FORMAT_CAPABILITY,
  type WordArtBlockProps,
} from './word-art.types'

export * from './word-art.presets'
export * from './agent'
export * from './word-art-resize'
export * from './word-art.types'
export type {WordArtCreateText} from '@ccc/blockcraft/snapshot-viewer/specs'
export {WordArtBlockComponent} from './word-art.block'

export interface WordArtBlockModel extends EditableBlockNative {
  flavour: 'word-art'
  nodeType: BlockNodeType.editable
  props: WordArtBlockProps
}

export const WordArtBlockSchema: IBlockSchemaOptions<WordArtBlockModel> = {
  flavour: 'word-art',
  nodeType: BlockNodeType.editable,
  component: WordArtBlockComponent,
  createSnapshot: (
    text?: WordArtCreateText,
    props?: Partial<WordArtBlockProps>,
  ) =>
    createWordArtBlockSnapshot(text, props) as IBlockSnapshot<WordArtBlockModel['props'], WordArtBlockModel['meta']>,
  metadata: {
    version: 2,
    label: '艺术字',
    description: '可编辑、可缩放和自由放置的艺术文字',
    icon: 'bc_icon bc_yishuzishengcheng',
    placeholder: '输入艺术字',
    plainTextOnly: true,
    selectionInteraction: {
      frame: 'selectable',
      escapeToFrame: 'always',
      editingBoundary: 'always',
    },
    objectDrag: 'handles',
    placement: {modes: ['relative', 'absolute']},
    objectFormat: WORD_ART_OBJECT_FORMAT_CAPABILITY,
    virtualization: {
      estimateHeight: ({props}) => normalizeWordArtProps(props).height,
    },
  },
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      'word-art': WordArtBlockComponent
    }

    interface IBlockCreateParameters {
      'word-art': [
        WordArtCreateText?,
        Partial<WordArtBlockProps>?,
      ]
    }
  }
}
