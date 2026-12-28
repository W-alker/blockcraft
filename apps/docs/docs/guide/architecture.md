# Core Architecture (Deep Dive)

BlockCraft is a block-based collaborative rich-text editor framework built natively on **Angular 20–22 (pure Zoneless)** and **Yjs CRDT**. Three architectural invariants govern every subsystem:

- **Yjs is the Single Source of Truth**: Local typing, plugin commands, undo/redo, track-changes revisions, and remote collaboration all flow through the exact same Yjs transaction and observation pipeline. Passive browser `contenteditable` mutations are never trusted.
- **Model-First, DOM-Derived**: Selection (`BlockSelection`), edit planning (`SelectionEditPlan`), write-protection (`BlockReadonlyManager`), and virtualization (`RootVirtualizationManager`) operate against the DOM-free `BlockModelGraph`. DOM is strictly a projected view.
- **Strict Domain Boundaries & Framework-Free Subpaths**: Shared content types, host ports, HTML/Markdown adapters, the readonly snapshot renderer, and the streaming Markdown viewer all ship as zero-Angular, zero-Yjs entrypoints.

---

## Layered Architecture & DDD Boundaries

```text
L3 · Host Application & Default Assembly (editor/ · apps/)
├── BlockCraftDoc · createBundledEditorCapabilities()
├── EDITOR_EXPERIENCES · @ccc/blockcraft-agent
└── 35+ Built-in Blocks · 111 Shapes · Plugin Suite

L2 · Document Editing Context (framework/doc · modules)
├── Data & Graph  : BlockModelGraph · DocCRUD · DocChain
│                   DocUploadManager · DocumentRevisionManager
├── Inline & IME  : InlineRuntime · ScrollBlot · CodeInlineRT
│                   InputTransformer · CompositionSession
├── Sel & Events  : SelectionManager · UIEventDispatcher
│                   ClipboardManager · DocPlugin · Interaction
└── View & Objects: DocVM · RootVirtualization · Pagination
                    Placement · Sizing · ObjectFormat · Scale

L1 · Shared Kernel & Zero-Framework Subpaths (Zero Angular)
├── Model & Ports : framework/model · framework/ports · global
└── Standalone    : adapters · snapshot-viewer · markdown-stream
```

### Runtime Engineering Guarantees

- **Pure Zoneless + 100% `OnPush`**: All 162 Angular components use `ChangeDetectionStrategy.OnPush` with zero `zone.js`, zero `NgZone`, and zero `@angular/material`. High-frequency DOM gestures (scrolling, dragging, resizing) stay pure DOM; committed view updates notify Angular via Signals or explicit `markForCheck()`.
- **Enforced Cross-Domain Rules**:
  - Selection never touches the Blot tree directly—it calls `EditableBlockComponent` APIs.
  - Plugins never mutate `Y.Text` or `Y.Map` directly—they go through `BlockComponent`, `DocCRUD`, and `DocChain`.
  - Block components never parse HTML/Markdown—format conversion lives exclusively in the `adapters/` anti-corruption layer.
  - Inline embed rendering and serialization are encapsulated in `EmbedConverter`.

---

## Central Orchestrator: `CoreBlockCraftDoc` & `BlockCraftDoc`

The domain base class `CoreBlockCraftDoc` (`framework/doc/document.ts`) receives runtime seams via constructor injection; the public `BlockCraftDoc` (`editor/`) layers default embeds and clipboard assembly on top. Each document instance coordinates these subsystems:

| Domain | Property / Entry | Class & Responsibility |
|--------|------------------|------------------------|
| **Data & Graph** | `doc.model` / `doc.crud` / `doc.chain()` | `BlockModelGraph` (DOM-free read-only index), `DocCRUD` (Yjs transactions & undo), `DocChain` (fluent mutation builder) |
| **View & Layout** | `doc.vm` / `doc.virtualization` / `doc.viewScale` / `doc.layoutMetrics` | `DocVM` (component lifecycle & sparse root), `RootVirtualizationManager` (windowed rendering), `DocumentViewScaleManager` (50%–200% zoom normalization), `DocumentLayoutMetricsManager` (typography facts) |
| **Input & Selection** | `doc.event` / `doc.selection` / `doc.inputManger` / `doc.clipboard` | `UIEventDispatcher` (3-tier bubbling), `SelectionManager` (anchor/head model), `InputTransformer` (input & IME interception; property name preserves historical spelling for compatibility), `ClipboardManager` |
| **Collaboration & Policy** | `doc.uploads` / `doc.revisions` / `doc.readonlyManager` / `doc.mutationPolicy` | `DocUploadManager` (zero-`blob:` uploads + Awareness heartbeat), `DocumentRevisionManager` (non-destructive track changes), `BlockReadonlyManager` (inherited `meta.lock`), `BlockMutationPolicyManager` |
| **Interaction & Objects** | `doc.interaction` / `doc.placement` / `doc.objectSizing` / `doc.objectFormat` / `doc.objectAnimation` | Five-tier `EDITOR_EXPERIENCES` policy, floating layout & object groups, responsive `wr`/`ar` sizing, unified shape/text-box/word-art styling, and object animations |
| **Host & Navigation** | `doc.navigateToBlock()` / `doc.overlayService` / `doc.messageService` | Mode-independent stable-ID scrolling, CDK overlay orchestration, and host notifications |

---

## Data Layer: Yjs CRDT & `BlockModelGraph`

### 1. Flat `yBlockMap` Tree Representation

Inside `Y.Doc`, BlockCraft stores every block in a top-level `Y.Map<YBlock>` (`blocks`) keyed by stable `id`, rather than deeply nested `Y.Map`s—enabling cheap cross-parent moves and deterministic incremental sync:

```text
yDoc.getMap('blocks') : Y.Map<YBlock>
├── "root-id"   → { id, flavour: "root", nodeType: "root", props: Y.Map, meta: Y.Map, children: Y.Array<string> }
├── "block-a"   → { id, flavour: "paragraph", nodeType: "editable", props: Y.Map, meta: Y.Map, children: Y.Text }
├── "block-b"   → { id, flavour: "table", nodeType: "block", props: Y.Map, meta: Y.Map, children: Y.Array<string> }
└── "block-c"   → { id, flavour: "image", nodeType: "void", props: Y.Map, meta: Y.Map }
```

- **`editable` blocks**: `children` is a `Y.Text` holding formatted text deltas and length-`1` inline embeds.
- **`block` / `root` containers**: `children` is a `Y.Array<string>` of direct child IDs generated via `generateId()`.
- **`void` blocks**: No `children`; state lives purely in `props` (images, formulas, attachments, embeds, dynamic material cards).

### 2. DOM-Free `BlockModelGraph`

`doc.model` observes `yBlockMap.observeDeep` to maintain `parentById`, `childrenById`, `siblingIndexById`, and a monotonic `structureRevision`, emitting:

- `structureChange$`: reachable additions/removals, affected parent IDs, and affected root IDs;
- `contentChange$`: content updates tagged with `'text'` and/or `'props'`;
- `textChange$`: inline text/attribute updates.

Selection, edit planning, readonly guards, `TableModelGrid`, floating object visibility, and virtualization all read `BlockModelGraph` directly—never requiring block components to be mounted.

### 3. Undo/Redo, Uploads & Isolated Content Composition

- **History-bound selection**: `DocUndoManager` stores `RelativeSelectionBookmark` (`Y.RelativePosition`) directly on Yjs `StackItem.meta`. On undo/redo, `SelectionHistoryRestorer` replays both selection and `TypingFormatState` atomically without stack drift.
- **Document-level upload aggregate (`DocUploadManager`)**: Strips `localObjectURL` before Yjs insertion so `blob:` URLs never leak into collaborative state; broadcasts live upload progress via `Awareness` monotonic `beat` heartbeats + timeout checks, completely decoupled from virtualized view unmounting.
- **Isolated region composition (`DocumentCompositionSession`)**: Composes a shared `sharedDoc` with host-supplied private region JSON into an isolated `editorDoc`, enforcing atomic cross-region write rejection and scoped undo stacks.

---

## Block Taxonomy & Object Subsystems

### 1. Four Node Categories & Declarative Schemas

| `nodeType` | Semantics | Base Class | Representative Flavours |
|------------|-----------|------------|-------------------------|
| `root` | Top-level document container | `BaseBlockComponent` | `root` |
| `editable` | Inline `Y.Text`, no block children | `EditableBlockComponent` | `paragraph`, `ordered`, `bullet`, `todo`, `blockquote`, `code`, `caption`, `mermaid-textarea`, `word-art` |
| `void` | No children, no inline text | `BaseBlockComponent` | `divider`, `page-divider`, `image`, `video`, `audio`, `attachment`, `bookmark`, `embed`, `formula`, `sticker`, `weather`, `date-card`, `person-card` |
| `block` | Structural container with block children | `BaseBlockComponent` | `callout`, `columns`, `column`, `table`, `table-row`, `table-cell`, `shape`, `text-box`, `mermaid`, `object-group`, `placement-layout` |

::: info Modeling Conventions
- **Headings (H1–H4) are not separate block flavours**—they live in `props.heading` on `paragraph`.
- **111 built-in geometric shapes** are presets of the single `shape` flavour, not 111 separate schemas.
- **`page-divider`** declares `metadata.rootOnly: true` and can only be inserted as a direct child of `root`.
:::

### 2. Unified Object Layout, Sizing & Styling

Beyond linear document flow, BlockCraft provides a full visual-object domain:

- **`BlockPlacementManager`**: Handles normal flow (`relative`), root-level floating planes (`placement-layout`: behind/in-front of text), and fixed-pixel `object-group` compositions.
- **`BlockObjectSizingManager`**: Persists responsive `wr` (percentage of root content width) and `ar` (aspect ratio) while staying backward-compatible with legacy pixel fields.
- **`BlockObjectFormatManager`**: Normalizes geometry, fills (solid, linear gradient, and inline `t:fill`), outlines, shadows, and `textAutoFit: 'resize-shape'` across shapes, text boxes, and word art.
- **`ObjectSelectionController`**: Optional headless object directory for navigation, scoping, and locating objects without mounting their views.

---

## Controlled Inline Engine: `ScrollBlot` & `InlineRuntime`

BlockCraft implements its own controlled Blot tree in `framework/block-std/inline/`:

```text
Y.Text (Source of Truth)
  → toDelta()
  → DocumentRevisionManager.projectInlineDeltas() (ephemeral relative-range attribution)
  → InlineRuntime.applyDelta(ops) [incremental patch] / render(deltas) [fallback rebuild]
  → ScrollBlot tree
      ├── TextBlot   (text run + attributes, length = text.length)
      ├── EmbedBlot  (atomic inline embed: mention / latex / image / shape, length = 1)
      ├── CursorBlot (ephemeral IME zero-width caret host, length = 0)
      └── BreakBlot  (trailing block break anchor, length = 0)
  → DOM (<div class="edit-container"> containing <c-element> / <c-text>)
```

- **Incremental patching with consistency guard**: Normal edits run `O(delta)` `applyDelta(ops)` patches, verified immediately against `Y.Text`; full `render()` runs only if an inconsistency is detected.
- **Bidirectional position mapping**: `InlinePositionMapper` translates between UTF-16 model offsets and DOM `(node, offset)` coordinates with UAX #29 grapheme cluster support.
- **Left/right inline floats**: Inline images, shapes, word art, and stickers share edge-pinned native CSS `float: left / right` geometry (`inline-float-layout.ts`), rendering identically in live editing, `SnapshotViewer`, and print/PDF.
- **Logical-line code runtime (`CodeInlineRuntime`)**: Caches Shiki tokenizer checkpoints per 64-line chunk inside persistent `<c-line>` containers with CSS-counter line numbers, acquiring a zero-length line-start `CursorBlot` lease during Chromium multi-candidate IME composition.

---

## Model-First Selection: `SelectionManager`

`BlockSelection` is an immutable `(anchor, head)` model; the native DOM `Selection` is a derived view. Five discriminated endpoint variants cover every editing gesture:

| Endpoint `type` | Semantics |
|-----------------|-----------|
| `text` | UTF-16 character `offset` inside an editable block |
| `selected` | Whole-block selection (void blocks, containers, floating objects, or groups) |
| `gap` | Collapsed blinking caret at a block's leading/trailing edge (`side: 'before' \| 'after'`); typing or Enter inserts an adjacent paragraph |
| `boundary` | Child boundary slot (`index: 0..childrenLength`) inside a container or root block |
| `table-cell` | Rectangular table selection (`tableId` + `blockId`) expanded across merged-cell closures by DOM-free `TableModelGrid` |

Key invariants:
- **Model-first commit**: Programmatic writes publish `BlockSelection` synchronously before projecting a directional Range through `SelectionSurfaceAdapter`, preventing WebKit/Safari from silently reinterpreting container selections.
- **Semantic scopes (`SelectionScopePolicy`)**: `document`, `table`, `columns`, `container`, and `transparent` policies govern cross-parent range boundaries (e.g., cross-column replacements delete covered content without merging text across columns).
- **Native input island isolation**: Focusing any `input`, `textarea`, `select`, or `[data-bc-native-input]` inside a block clears `BlockSelection` and yields control to native form editing.
- **Remote reconciliation**: `RemoteSelectionReconciler` maps live `Y.RelativePosition` bookmarks across remote Yjs transactions instead of scraping stale DOM Ranges.

---

## Fail-Closed Input & CJK IME Pipeline

```text
beforeInput / keydown / compositionstart
  → UIEventDispatcher routes to InputTransformer
  → Event adapter reads live BlockSelection or normalizes StaticRange endpoints
  → Pure planner (selection-edit-plan.ts): zero DOM reads → short-lived SelectionEditPlan
  → Permission preflight (readonly-write-footprint.ts): checks locks & composition ownership
  → Executor: Yjs transaction + undo bookmark + authoritative cursor recipe
  → Yjs observe → InlineRuntime.applyDelta() projects DOM
```

- **Fail-closed guard**: Whenever selection endpoints are stale, deleted, locked, or unsupported, Input calls `preventDefault()` and clears selection—never letting native `contenteditable` mutate DOM unsupervised.
- **Deterministic CJK IME (`CompositionSession`)**:
  - Captures a relative commit anchor on `compositionstart`. When starting from `gap`, `boundary`, `table-cell`, or whole-block selection, structural paragraph materialization and the final `compositionend` commit share **one `DocUndoManager` capture group**, guaranteeing atomic undo even after long IME sessions.
  - Shares `TypingFormatState` and persisted `props.textDefaults` with toolbars and normal input, and records one atomic revision when track-changes mode is active.
  - When absolute floating objects are selected, `BlockPlacementManager.isAbsoluteObjectSelection()` isolates text input/IME while preserving `Delete/Backspace` removal and `1px` arrow-key nudging.

---

## Three-Tier Event Dispatch, Plugins & Five-Tier Experiences

### 1. Three-Tier Event Bubbling (`UIEventDispatcher`)

DOM events bubble through three deterministic tiers; returning `true` consumes the event and stops propagation:

1. **Block tier**: `@EventListen` handlers on the target block component;
2. **Flavour tier**: Plugin handlers scoped to a specific block flavour;
3. **Global tier**: Document-wide plugin handlers and `@BindHotKey` bindings (`shortKey` maps automatically to `Cmd` on macOS and `Ctrl` on Windows/Linux).

### 2. Plugins & `EDITOR_EXPERIENCES`

- Every `DocPlugin` implements symmetric `init()` / `destroy()` hooks and can register typed local UI toggles via `defineInteractionConfig()`.
- `EDITOR_EXPERIENCES` defines five stable host presets (`focus`, `light`, `mixed`, `layout`, `design`) that coordinate toolbars, hover affordances, and layout handles via `doc.interaction.setExperience(...)` with sparse host overrides.

---

## Further Reading

- **Large-Document Virtualization & Sparse Pagination**: [Virtual Rendering Design](./virtual-rendering)
- **CSS Tokens, View Scale & Live Pagination**: [Theming & Pagination](./theming)
- **Realtime Sync, Document Uploads & Track Changes**: [Collaboration & Uploads](./collaboration)
- **Zero-Framework Standalone Packages (Node / React / Vue / Vanilla DOM)**: [Framework-Agnostic Packages](../standalone/overview)
- **Controlled Document Agent & Bundled AI Skills**: [AI Skill Pack & Document Agent](../ai/overview)
