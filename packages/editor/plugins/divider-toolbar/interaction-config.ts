import {defineInteractionConfig} from '../../framework/doc/interaction-schema'

export const DIVIDER_TOOLBAR_INTERACTION = defineInteractionConfig({
  namespace: 'dividerToolbar', label: '分割线工具栏', fields: {
    enabled: {
      type: 'boolean', label: '显示分割线工具栏', default: true,
      presets: {immersive: false},
    },
    autoOpen: {
      type: 'boolean', label: '选中后自动展开样式面板', default: false,
      presets: {design: true}, experiences: {layout: false},
    },
  },
})
