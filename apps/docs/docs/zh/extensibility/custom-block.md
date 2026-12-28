# 创建自定义 Block

每个自定义块由两部分组成：继承 `BaseBlockComponent`（或 `EditableBlockComponent`）的 Angular Standalone 组件，以及一份 `IBlockSchemaOptions` Schema 注册描述。

## 1. 选择合适的 `nodeType`

- **`editable`**：拥有行内富文本（`Y.Text`）、无子块 → 继承 `EditableBlockComponent`
- **`void`**：原子媒体或卡片组件，无子块、无行内文字 → 继承 `BaseBlockComponent`
- **`block`**：容器块，包含子块集合 → 继承 `BaseBlockComponent`

## 2. 编写块组件

遵循全 Zoneless 与 `OnPush` 规范（无需声明冗余 `standalone: true`，使用 `host: {}` 替代 `@HostBinding`/`@HostListener`，所有属性写入通过 `updateProps()` 走 Yjs 事务）：

```typescript
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BaseBlockComponent, BlockNodeType, type IBlockSchemaOptions } from '@ccc/blockcraft';

export interface NoticeBlockProps {
  tone: 'info' | 'warning';
  title: string;
}

@Component({
  selector: 'div.notice-block',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="notice-card" [attr.data-tone]="props.tone">
      <strong>{{ props.title }}</strong>
    </div>
  `,
  host: {
    '[class.notice-block--readonly]': 'isReadonly',
  },
})
export class NoticeBlockComponent extends BaseBlockComponent<any> {
  setTitle(nextTitle: string) {
    // updateProps 会进入 Yjs 事务并自动记录 Undo
    this.updateProps({ title: nextTitle });
  }
}
```

## 3. 注册 Schema

```typescript
import { generateId } from '@ccc/blockcraft';

export const NoticeBlockSchema: IBlockSchemaOptions = {
  flavour: 'notice',
  nodeType: BlockNodeType.void,
  component: NoticeBlockComponent,
  createSnapshot: (title = '提示', tone: 'info' | 'warning' = 'info') => ({
    id: generateId(),
    flavour: 'notice',
    nodeType: BlockNodeType.void,
    props: { title, tone },
    meta: {},
    children: [],
  }),
  metadata: {
    version: 1,
    label: '提示卡片',
    description: '宿主自定义提示块',
    isLeaf: true,
    includeChildren: ['root', 'callout', 'column'],
  },
};
```

将 `NoticeBlockSchema` 合并进 `DocConfig.schemas` 即可生效。若需要让 AI Agent 理解或生成该块，可在块目录下新增 `agent/index.ts` 并调用 `defineBlockAgentCapability()`。
