# 创建 Plugin 与快捷键

Plugin 用于在不修改框架内核的前提下扩展快捷键、事件拦截、CDK 浮层工具栏与交互策略。

## 生命周期与事件装饰器

继承 `DocPlugin`，保持 `init()` 与 `destroy()` 严格对称（释放全部 RxJS 订阅、定时器与 CDK Overlay）：

```typescript
import {
  BindHotKey,
  DocPlugin,
  EventListen,
  UIEventStateContext,
} from '@ccc/blockcraft';

export class WordCountPlugin extends DocPlugin {
  override name = 'word-count';
  override version = 1;

  override init(): void {
    // 订阅文档流或初始化浮层服务
  }

  // shortKey 自动适配 macOS Cmd 与 Windows/Linux Ctrl
  @BindHotKey({ key: 'k', shortKey: true, shiftKey: true })
  onShowWordCount(ctx: UIEventStateContext): boolean {
    ctx.preventDefault();
    const text = this.doc.root?.textContent() ?? '';
    console.info('当前字数：', text.length);
    return true; // 返回 true 表示事件已消费并阻止继续冒泡
  }

  @EventListen('keyDown', { flavour: 'paragraph' })
  onParagraphKeyDown(_ctx: UIEventStateContext): void {
    // 返回 void/false 允许事件继续向全局冒泡
  }

  override destroy(): void {
    // 清理订阅与 Overlay
  }
}
```

## 接入五档编辑体验配置

使用 `defineInteractionConfig()` 声明插件在不同体验档位下的默认行为，避免在框架核内硬编码插件白名单：

```typescript
import { defineInteractionConfig } from '@ccc/blockcraft';

export const MY_TOOLBAR_INTERACTION = defineInteractionConfig({
  namespace: 'myToolbar',
  label: '自定义工具栏',
  fields: {
    enabled: {
      type: 'boolean',
      label: '启用浮动栏',
      default: true,
      presets: { immersive: false, mixed: true, design: true },
    },
  },
});
```

在插件内通过 `this.doc.interaction.get(MY_TOOLBAR_INTERACTION).enabled` 获取类型化解析结果。

## 插件开发约束

- 严禁在插件中直接操作 `Y.Text` / `Y.Map`，须统一经由 `BlockComponent`、`doc.crud` 或 `doc.chain()` 写入。
- 每个 `BlockCraftDoc` 必须持有独立的插件实例，不可跨文档复用。
- 浮动工具栏与弹窗须通过 CDK `OverlayService` 挂载，不污染文档 `.edit-container` DOM。
