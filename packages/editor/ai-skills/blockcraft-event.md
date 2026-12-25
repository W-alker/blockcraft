# BlockCraft: Event System Deep Dive

> **Level 2: Mechanism Deep Dive** — Only read this when modifying event dispatch or handling.
>
> Last updated: 2026-12-25

## 编辑模式前置协调（未发布）

Doc 自动装配 `DocumentInteraction`，在 ownerDocument 捕获阶段跟踪所属文档的指针会话，
当 `policy.native.layoutControls` 为 false 时消费对象控制点的 pointerdown/click；流式内容媒体控件（`shape-resizer[data-bc-flow-media-control]`、`inline-image-resizer`）改由 `policy.native.flowMediaControls` 独立控制，`bc-drag-handle` 不再被 `layoutControls` 拦截；始终保留文字输入路径。
监听在 Angular zone 外注册，Doc 销毁时移除。模式 UI 由根级属性和已有选区投影驱动。
InputTransformer/CompositionSession、事件名、payload 和原三级分发契约不变；
输入、按住指针或拖动期间拒绝切换预设或覆盖。`policyChanges$` 用于有效配置变化，`changes$` 仅表示预设标签。

## Architecture Overview

```
DOM event (click, keyDown, beforeInput, etc.)
  → Event Control (KeyboardControl, MouseControl, etc.)
  → UIEventDispatcher.emit(eventName, state)
  → Three-tier scope routing:
      1. Block ID scope (exact match)
      2. Flavour scope (all blocks of that type)
      3. Global scope (catch-all)
  → Event bubbles up block tree (block → parent → ... → root)
  → Handler returns true → stops propagation
```

## Key Files

| File | Purpose |
|------|---------|
| `framework/block-std/event/dispatcher.ts` | `UIEventDispatcher` — main dispatcher |
| `framework/block-std/event/control/` | Event controls that translate DOM events |
| `framework/block-std/event/state/` | `UIEventStateContext`, `EventSourceState` |
| `framework/block-std/event/base/` | `UIEventState` base class |
| `framework/block-std/event/decorators/` | `@EventListen`, `@BindHotKey`, `registerClassEvents` |

## Event Names (34 Total)

```
beforeInput, focusIn, focusOut,
click, doubleClick, tripleClick,
mouseDown, mouseMove, mouseUp, mouseEnter, mouseLeave,
dragStart, dragEnter, dragMove, dragLeave, dragEnd, drop,
keyDown, keyUp,
selectionChange,
compositionStart, compositionUpdate, compositionEnd,
cut, copy, paste,
selectStart, selectEnd,
contextMenu, wheel, pinch, pan
```

## Native Input Target Bypass

The root dispatcher and event controls treat native form controls as **input islands**:

- Native `input`, `textarea`, and `select` targets bypass editor `beforeInput`
- keyboard hotkeys, composition events, paste handling, mouse events, and selection gesture tracking also bypass those targets
- custom widgets can opt into the same behavior with `data-bc-native-input`

This keeps block-local forms from accidentally triggering document commands such as Enter-to-split, Backspace merge, mention trigger detection, or slash transforms.

## Selection-Sourced Events Without A Model Selection

Selection-sourced events normally route from `doc.selection.value.commonParent`, then bubble through the block tree and finally run global handlers. If `doc.selection.value` is `null`, the dispatcher now still runs **global** handlers (`@EventListen('beforeInput')`, `@EventListen('compositionStart')`, etc. with no `flavour` / `blockId`) instead of dropping the event.

This is intentional for fail-closed input control: a native browser selection may exist inside the editor even when BlockCraft cannot normalize it into `BlockSelection`. Global input handlers must still get a chance to `preventDefault()` so the browser cannot mutate DOM outside Yjs.

Model-only table-cell selections are the special case: because their `commonParent` is the table block while the actionable focus is the anchor/head cells, selection-sourced events start from the anchor/head cell ids and then bubble to rows/table/root. This lets `{flavour: 'table-cell'}` keyboard handlers consume Arrow keys even when `document.getSelection()` has no native focus node.

## Three-Tier Scope Routing

When an event fires, handlers are checked in this order:

### Tier 1: Block ID Scope
```typescript
// Only fires for a specific block instance
this.doc.event.on('click', blockId, handler)

// Or via decorator with blockId option
@EventListen('click', { blockId: 'specific-id' })
```

### Tier 2: Flavour Scope
```typescript
// Fires for all blocks of a given flavour
this.doc.event.on('click', 'paragraph', handler)

// Or via decorator — most common pattern
@EventListen('click', { flavour: 'paragraph' })
```

### Tier 3: Global Scope
```typescript
// Fires for all blocks (catch-all)
this.doc.event.on('click', handler)

// Or via decorator with no scope
@EventListen('click')
```

## Event Bubbling

Events bubble up the block tree. For a deeply nested block:

```
table-cell (tier 1 → tier 2 → tier 3)
  → table-row (tier 1 → tier 2 → tier 3)
  → table (tier 1 → tier 2 → tier 3)
  → root (tier 1 → tier 2 → tier 3)
```

A handler returning `true` stops the bubble.

## UIEventStateContext

```typescript
interface UIEventStateContext {
  state: {
    source: EventSourceState;  // Which block, DOM event, etc.
    event: Event;              // Original DOM event
  };
  preventDefault(): void;
  stopPropagation(): void;
}

interface EventSourceState {
  block: BlockComponent;       // The source block
  element: HTMLElement;        // The DOM element
  event: Event;                // Raw DOM event
}
```

## Decorator API

### @EventListen

```typescript
@EventListen(eventName: EditorEventName, options?: {
  flavour?: string;    // Tier 2: flavour scope
  blockId?: string;    // Tier 1: block ID scope
  // No options = Tier 3: global scope
})
methodName(ctx: UIEventStateContext): boolean | void {
  // return true to consume (stop propagation)
}
```

### @BindHotKey

```typescript
@BindHotKey(trigger: {
  key: string;           // Key name (a-z, 0-9, etc.)
  shortKey?: boolean;    // Ctrl (Win) / Cmd (Mac)
  shiftKey?: boolean;
  altKey?: boolean;
}, options?: EventOptions)
methodName(ctx: UIEventStateContext): boolean | void {
  ctx.preventDefault();
  return true;
}
```

### Decorator Registration

Decorators store metadata via `Reflect.defineMetadata`. The `registerClassEvents()` function (called in `DocPlugin.register()`) reads this metadata and wires up the handlers:

```typescript
// Happens automatically in DocPlugin.register():
registerClassEvents.call(this, doc);
// Reads @EventListen metadata → doc.event.on(...)
// Reads @BindHotKey metadata → doc.event.bindHotkey(...)
```

## Programmatic Event Binding

For dynamic event binding (not via decorators):

```typescript
// In a plugin's init()
const dispose = this.doc.event.on('click', 'image', (ctx) => {
  // handle...
  return true;
});

// Cleanup in destroy()
dispose();

// Temporary hotkey binding
const dispose = this.doc.event.bindHotkey(
  { key: 'ArrowDown' },
  (ctx) => { /* handle */ return true; }
);
```

## When to Read Source Files

- **Adding new event types**: Read `UIEventDispatcher`, event controls
- **Changing event routing logic**: Read `UIEventDispatcher.emit()`
- **Understanding decorator internals**: Read `decorators/index.ts`
- **Modifying keyboard event handling**: Read `KeyboardControl`
- **Modifying mouse event handling**: Read `MouseControl`
- **Understanding state context**: Read `UIEventState`, `EventSourceState`
