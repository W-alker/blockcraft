# Inline Embeds & Content Adapters

## Inline Embeds (`EmbedConverter`)

Inline embeds live inside `Y.Text` as atomic length-1 object inserts (e.g., `@mention`, inline LaTeX, dates, badges). Implement `EmbedConverter` to project them to DOM and clean up resources on detach:

```typescript
import type { DeltaInsertEmbed, EmbedConverter } from '@ccc/blockcraft';

export const TagEmbedConverter: EmbedConverter = {
  type: 'tag',
  toView(delta: DeltaInsertEmbed): HTMLElement {
    const el = document.createElement('span');
    el.className = 'bc-inline-tag';
    el.textContent = String((delta.insert as Record<string, unknown>)['tag'] ?? '');
    return el;
  },
  onDestroy(_el: HTMLElement): void {
    // Dispose any attached listeners or tooltips
  },
};
```

Register the converter in `DocConfig.embeds` as `['tag', TagEmbedConverter]`.

## Bidirectional Adapters (HTML / Markdown / DOCX)

BlockCraft converts external formats through an AST-based anti-corruption layer (`ASTWalker` + `AdapterRegistry`) so block components never parse raw HTML or Markdown directly.

- **`@ccc/blockcraft/adapters`**: Pure conversion kernel (HTML ↔ Snapshot, Markdown ↔ Snapshot) with zero Angular, DOM, or Yjs dependencies.
- **`@ccc/blockcraft/adapters/bundled`**: Default `BUNDLED_ADAPTER_REGISTRY` covering 35 built-in blocks and 10 inline embeds.
- **`@ccc/blockcraft/adapters/docx`**: DOCX import adapter with shared media resource resolution and MHTML embedded image extraction.
- **`@ccc/blockcraft/adapters/yne`**: Pure Youdao Note (`text/yne-json` & HTML fallback) parser.

### Registering Custom Matchers

```typescript
import { createBundledAdapterRegistry } from '@ccc/blockcraft/adapters/bundled';

const registry = createBundledAdapterRegistry();
registry.registerBlock({
  flavour: 'notice',
  fromHtml: {
    match: node => node.type === 'element' && node.tagName === 'aside',
    toSnapshot: ({ node }) => ({
      id: '',
      flavour: 'notice',
      nodeType: 'void',
      props: { title: 'Imported Notice', tone: 'info' },
      meta: {},
      children: [],
    }),
  },
});
```

### Host Link-to-Block Resolution (`LINK_BLOCK_RESOLVER`)

When a host wants pasted business URLs to convert into custom blocks (such as embedded spreadsheets or attachments) without hardcoding business logic into the editor, provide `LINK_BLOCK_RESOLVER` in your Angular injector. BlockCraft handles menus, selection ranges, `AbortSignal` cancellation, readonly guards, and Undo automatically.
