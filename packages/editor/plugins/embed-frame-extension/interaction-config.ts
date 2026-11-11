import {defineInteractionConfig} from '../../framework/doc/interaction-schema'

export const EMBED_TOOLBAR_INTERACTION = defineInteractionConfig({
  namespace: 'embedToolbar', label: '嵌入工具栏', fields: {
    enabled: {type: 'boolean', label: '显示嵌入编辑工具栏', default: true,
      presets: {immersive: false}, experiences: {light: false}},
  },
})
