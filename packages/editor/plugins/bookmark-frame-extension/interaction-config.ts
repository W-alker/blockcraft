import {defineInteractionConfig} from '../../framework/doc/interaction-schema'

export const BOOKMARK_TOOLBAR_INTERACTION = defineInteractionConfig({
  namespace: 'bookmarkToolbar', label: '网页卡片工具栏', fields: {
    enabled: {type: 'boolean', label: '显示网页卡片工具栏', default: true, presets: {immersive: false}, experiences: {light: false}},
  },
})
