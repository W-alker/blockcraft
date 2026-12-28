# Creating a Custom Block

Every block in BlockCraft consists of two parts: an Angular standalone component extending `BaseBlockComponent` (or `EditableBlockComponent`) and a `IBlockSchemaOptions` registration descriptor.

## 1. Choose the Right `nodeType`

- **`editable`**: Block owns inline rich text (`Y.Text`) with no child blocks → extend `EditableBlockComponent`
- **`void`**: Atomic media or widget with neither text nor child blocks → extend `BaseBlockComponent`
- **`block`**: Container holding child blocks → extend `BaseBlockComponent` and mount a children host

## 2. Implement the Component

Follow BlockCraft's Zoneless & OnPush rules (no redundant `standalone: true`, no `@HostBinding`/`@HostListener`, no direct Yjs mutations outside `updateProps()` / `DocCRUD`):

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
    // updateProps writes through Yjs and creates an Undo entry
    this.updateProps({ title: nextTitle });
  }
}
```

## 3. Define & Register the Schema

```typescript
import { generateId } from '@ccc/blockcraft';

export const NoticeBlockSchema: IBlockSchemaOptions = {
  flavour: 'notice',
  nodeType: BlockNodeType.void,
  component: NoticeBlockComponent,
  createSnapshot: (title = 'Notice', tone: 'info' | 'warning' = 'info') => ({
    id: generateId(),
    flavour: 'notice',
    nodeType: BlockNodeType.void,
    props: { title, tone },
    meta: {},
    children: [],
  }),
  metadata: {
    version: 1,
    label: 'Notice',
    description: 'Highlighted host notice card',
    isLeaf: true,
    includeChildren: ['root', 'callout', 'column'],
  },
};
```

Pass `NoticeBlockSchema` in `DocConfig.schemas` alongside `createBundledEditorCapabilities().schemas`. For AI discoverability, colocate an optional `agent/index.ts` calling `defineBlockAgentCapability()`.
