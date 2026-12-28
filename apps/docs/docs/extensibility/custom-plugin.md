# Creating a Custom Plugin & Hotkeys

Plugins extend BlockCraft with keyboard shortcuts, DOM event interception, floating overlays, and configurable interaction policies — without modifying core framework classes.

## Lifecycle & Event Decorators

Extend `DocPlugin` and keep `init()` and `destroy()` strictly symmetric (always clean up RxJS subscriptions, DOM listeners, and CDK Overlays):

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
    // Subscribe to doc streams or mount CDK overlays
  }

  // shortKey maps automatically to Cmd on macOS and Ctrl on Windows/Linux
  @BindHotKey({ key: 'k', shortKey: true, shiftKey: true })
  onShowWordCount(ctx: UIEventStateContext): boolean {
    ctx.preventDefault();
    const text = this.doc.root?.textContent() ?? '';
    console.info('Word count:', text.length);
    return true; // Return true to mark event consumed and stop bubbling
  }

  @EventListen('keyDown', { flavour: 'paragraph' })
  onParagraphKeyDown(_ctx: UIEventStateContext): void {
    // Returning void/false lets the event bubble to global handlers
  }

  override destroy(): void {
    // Unsubscribe and dispose overlays
  }
}
```

## Declaring Interaction Experience Configs

Plugins can opt into BlockCraft's five-tier Editing Experience system using `defineInteractionConfig()`:

```typescript
import { defineInteractionConfig } from '@ccc/blockcraft';

export const MY_TOOLBAR_INTERACTION = defineInteractionConfig({
  namespace: 'myToolbar',
  label: 'My Toolbar',
  fields: {
    enabled: {
      type: 'boolean',
      label: 'Enable Floating Bar',
      default: true,
      presets: { immersive: false, mixed: true, design: true },
    },
  },
});
```

Read resolved settings via `this.doc.interaction.get(MY_TOOLBAR_INTERACTION).enabled`.

## Plugin Rules

- Never access `Y.Text` or `Y.Map` directly from a plugin — mutate through `BlockComponent` public methods, `doc.crud`, or `doc.chain()`.
- Always instantiate a fresh plugin instance per `BlockCraftDoc`.
- Mount floating UI through Angular CDK `OverlayService` rather than injecting foreign DOM inside `.edit-container`.
