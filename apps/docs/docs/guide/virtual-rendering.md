# Virtual Rendering Design

For long documents containing thousands of blocks, BlockCraft ships **model-first root-child windowing** in `packages/editor/framework/modules/virtualization/`.

Virtual rendering is opt-in (`enabled: false` by default) and configured via `DocConfig.virtualization`. Enabling it requires no changes to block data schemas, CRDT sync protocols, or most plugins.

## Core Design Principles

1. **Full Model Always Resident, Views Mounted on Demand**
   Yjs (`doc.yBlockMap`) and the read-only `BlockModelGraph` (`doc.model`) remain 100% complete in memory. Block existence, ancestry, props, text lengths, and deltas are always readable without mounted DOM. `DocVM` (in sparse root mode `_sparseRoot`) materializes Angular components only for direct root children inside the projected viewport or holding an active mount lease.
2. **Direct Root Children as the Window Unit (with Per-Object Floating Layers)**
   Container subtrees (`table`, `callout`, `columns`, etc.) mount, retain, and destroy atomically as a single root render unit. The sole intentional exception is a root-level `placement-layout` layer, whose direct absolute objects virtualize individually via an interval tree.
3. **Projected-Height Budgets Instead of Item Counts**
   Both the visible window and `overscanViewports` are budgeted in **projected CSS pixels**, not block counts—preventing a handful of oversized tables or media blocks from creating unbounded DOM.
4. **Pluggable Vertical Projection & Bounded Fallback**
   Continuous flow layout and sparse pagination share the same `VerticalLayoutProjection` query seam. If repeated reconciliation failures occur, the manager clears spacers and degrades gracefully to full-document mounting so the editor never gets stuck blank.

---

## Architecture & Module Collaboration

```text
Y.Doc / yBlockMap (Single Source of Truth)
└── BlockModelGraph (doc.model: structure / content streams)
    └── RootVirtualizationManager (Coordinator + Mount Adapter)
        ├── Geometry & Projection
        │   ├── HeightMap (Fenwick) + RootContinuousHeightModel
        │   ├── model-height-estimator (DOM-free estimation)
        │   ├── HeightObserver (ResizeObserver + viewScale)
        │   └── Continuous / Custom VerticalLayoutProjection
        ├── Window & Ownership
        │   ├── PinRegistry + mergeToSegments + SpacerLayer
        │   ├── RootVirtualizationWindow (stable-scroll skip)
        │   ├── ScrollAnchor (native overflow-anchor off)
        │   └── AbsolutePlacementVisibilityIndex (interval tree)
        ├── Enhancement & Observability
        │   ├── RootIdlePrefetchController (near + sweep lanes)
        │   ├── RootBlockNavigationController (bounded center)
        │   └── RootVirtualizationDiagnostics (snapshot)
        └── View Output
            └── DocVM (mount / retain LRU / destroy) + Spacer
```

### Internal Subsystems

| Module | File | Responsibility |
|--------|------|----------------|
| `RootVirtualizationManager` | `root-virtualization-manager.ts` | Owns canonical root order, single `HeightMap`, projection handoff, view leases, single-RAF reconciliation, and fallback |
| `HeightMap` | `height-map.ts` | `Float64Array` Fenwick-tree prefix sums: `O(log N)` height updates, prefix offsets, range heights, and binary-lifted offset lookup |
| `RootContinuousHeightModel` | `root-continuous-height-model.ts` | Tracks continuous height provenance (`estimated` / `measured` / `stale`), block semantics cache, and suspended estimate journal replay |
| `model-height-estimator` | `model-height-estimator.ts` | Pure DOM-free estimation pipeline (Schema hook → object sizing → editable typography/floats → bounded stratified table sampling) |
| `HeightObserver` | `height-observer.ts` | `ResizeObserver` measuring layout stride to next sibling, normalized by `doc.viewScale.geometryScale` with per-`Element` deduplication |
| `PinRegistry` | `pin-registry.ts` | Merges independent mount owners (`selection`, `projection`, `block-navigation`, `block-view-leases`, `full-document-view`, `idle-prefetch-near`) into one sorted index set |
| `mergeToSegments` / `ProjectionSpacerLayer` | `segment-merger.ts` / `spacer-layer.ts` | Coalesces viewport and pinned indices into contiguous `RenderedSegment` intervals and syncs `.bc-virtual-spacer` placeholders for unmounted gaps |
| `RootVirtualizationWindow` | `root-virtualization-window.ts` | Snapshots the last reconciled DOM window so scroll-only frames hitting the identical window skip component, observer, spacer, and `viewChange$` work |
| `AbsolutePlacementVisibilityIndex` | `absolute-placement-visibility-index.ts` | Pure-model interval tree (`BandTree`) for root `placement-layout` layers: mounts fixed objects by viewport band while keeping auto-fit text objects resident |
| `RootIdlePrefetchController` | `root-idle-prefetch-controller.ts` | Opt-in browser-idle geometry warm-up (directional near lane + nearest-distance sweep lane) with strict budgets and interaction pausing |
| `RootBlockNavigationController` | `root-block-navigation-controller.ts` | Stable-ID `scrollToBlock()` orchestration with temporary navigation pin and bounded animation-frame center correction |
| `RootVirtualizationDiagnostics` | `root-virtualization-diagnostics.ts` | Read-only `VirtualDocumentSnapshot` generator with FNV signature hashing and revision tracking |

---

## Host Configuration & Schema Contracts

### 1. Configuring `VirtualizationConfig`

Enable root virtualization on `BlockCraftDoc`:

```typescript
const doc = new BlockCraftDoc({
  // ...core doc config
  virtualization: {
    enabled: true,
    idlePrefetch: false,          // default false; opt-in idle warm-up for safe text roots
    overscanViewports: 1,         // 1 viewport above & below visible area (3 viewports total)
    segmentMergeGap: 2,           // max omitted roots merged between adjacent leases
    retainedViewLimit: 12,        // LRU cache of detached root views before destruction
    estimatedHeights: {           // pre-measurement fallback heights by flavour (default 48px)
      paragraph: 32,
      table: 240,
      code: 180,
    },
    resolveViewRetention: ({ flavour }) =>
      flavour === 'custom-player' ? 'keep-alive' : undefined,
  },
});
```

#### Option Defaults & Constraints

| Option | Default | Behavior |
|--------|---------|----------|
| `enabled` | `false` | Enables model-first root-child virtualization |
| `idlePrefetch` | `false` | Enables background idle geometry warm-up for explicitly safe text roots |
| `overscanViewports` | `1` | Projected-height overscan multiplier above and below the viewport; unused budget near document edges shifts to the opposite side |
| `segmentMergeGap` | `2` | Merges two segments separated by at most `N` roots when omitted projected height is ≤ `0.25 × viewportHeight` and no idle-prefetch pins are active |
| `retainedViewLimit` | `12` | Maximum detached root `ComponentRef`s retained for fast remount before LRU eviction |
| `estimatedHeights` | `{}` | Per-flavour fallback heights prior to live DOM measurement (global fallback: `48px`) |
| `resolveViewRetention` | `undefined` | Optional host callback overriding Schema `viewRetention` (`'virtual'` or `'keep-alive'`) |

### 2. Schema-Owned Virtualization Metadata

Custom blocks can opt into model-driven height estimation, retention, or idle prefetch through `schema.metadata.virtualization`:

```typescript
export const CustomChartBlockSchema: IBlockSchemaOptions<CustomChartModel> = {
  flavour: 'custom-chart',
  nodeType: BlockNodeType.void,
  component: CustomChartBlockComponent,
  createSnapshot: /* ... */,
  metadata: {
    version: 1,
    label: 'Chart',
    virtualization: {
      // 1. Synchronous, deterministic, DOM/network-free height estimate in CSS pixels
      estimateHeight: ({ props, fallbackHeight }) =>
        typeof props.height === 'number' ? props.height : fallbackHeight,

      // 2. 'virtual' (default windowed unmount) or 'keep-alive' (retain DOM state once mounted)
      viewRetention: 'keep-alive',

      // 3. Opt-in for idlePrefetch (only for side-effect-free, reversible text blocks)
      // speculativeMount: 'safe',
    },
  },
};
```

::: tip Typography Facts (`layoutMetrics`)
Height estimation performs zero `getComputedStyle()` reads. By default, the editor reads base font size and line height once during document initialization, or accepts explicit values via `DocConfig.layoutMetrics`. If your host changes `--bc-fs` or `--bc-lh` at runtime, call `doc.updateLayoutMetrics({ baseFontSize, lineHeight })` or `doc.refreshLayoutMetrics()` to refresh both continuous and sparse pagination projections.
:::

---

## Core Mechanisms Deep Dive

### 1. Model-Only Estimation & Live Measurement (`HeightMap` + `HeightObserver`)

Before a root block mounts, its projected height resolves through a deterministic precedence chain:

1. **Zero-height fast path**: `placement-layout` root layers and blocks hidden by `doc.revisions.getBlockPresentation(id).hidden` resolve to `0px`.
2. **Schema estimator**: Invokes `schema.metadata.virtualization.estimateHeight(context)` (used by built-in `shape` and `word-art` schemas to honor persisted fixed frame heights).
3. **Object sizing**: Resolves `doc.objectSizing.resolve(flavour, props)` (e.g., responsive `wr`/`ar` media blocks) plus child estimates.
4. **Editable typography & inline floats**: Uses `baseFontSize`, `lineHeight`, paragraph spacing (`psb` / `psa`), inline font sizes, and left/right wrapped inline image exclusion geometry.
5. **Bounded stratified table sampling**: Deliberately **ignores** legacy `table-row.props.height` (which is unstable across continuous and paginated layouts). Instead, it samples at most **96 rows × 24 cells/row × 12 children/cell**, reads `O(1)` `Y.Text.length` without materializing rich deltas, and projects total height with a 10% trimmed mean. Ordinary nested text edits skip re-estimating unmounted tables.
6. **Fallback**: Falls back to `estimatedHeights[flavour]` or `48px`.

Once a root mounts, `HeightObserver` supplies authoritative DOM geometry:

- **Layout stride first**: Measures `nextSibling.top - target.top` divided by `doc.viewScale.geometryScale`, capturing inter-block `segmentGap` naturally; falls back to `borderBoxSize` / `contentRect` when no next sibling/spacer is adjacent.
- **Per-element deduplication**: Remembers the last reported layout stride in a `WeakMap<Element, number>` across retain/remount cycles and suppresses sub-`0.5px` drift.
- **Fenwick-tree prefix sums**: `HeightMap.update()` and binary-lifted `findIndexByOffset()` run in `O(log N)`; only structural root rebuilds take the cold `O(N)` path.

### 2. Scroll Anchoring & Native Overflow-Anchor Isolation

Whenever offscreen estimates, live measurements, structural edits, or projection handoffs shift vertical geometry above the viewport, `scroll-anchor.ts` preserves the user's visual anchor:

1. Before applying geometry or structure changes, the manager captures `{ blockId, relativeOffset }` for the leading root block at the viewport top (preferring live DOM coordinates when mounted).
2. If that anchor block is removed or replaced, resolution prefers the nearest surviving sibling **above** the deleted anchor so in-place block conversions never drag the viewport downward.
3. While continuous virtualization is active, `acquireOverflowAnchorNone(scrollContainer)` disables native browser CSS scroll anchoring so Blink/Gecko do not double-compensate the same `scrollTop` delta. The host's original `overflow-anchor` value is restored on pagination activation, fallback, or disposal.

### 3. Multi-Source Pinning (`PinRegistry`) & Stable-Window Skipping

Each coalesced animation frame (`reconcileFrame`) merges the projected viewport interval with all active pin sources:

| Pin Source | Owner | Lifecycle |
|------------|-------|-----------|
| `selection` | `SelectionManager` | Pins **only the start and end root units** (and adjacent children for root boundary ranges); selected middle blocks stay virtualized |
| `projection` | `SelectionProjectionMountAdapter` | Released once DOM selection projection settles or is superseded |
| `block-navigation` | `RootBlockNavigationController` | Released once target centering stabilizes (2 frames within `1px`) or after 8 frames |
| `block-view-leases` | `acquireBlockViewLease()` / `keep-alive` | Held until the returned idempotent release callback runs or the block is deleted |
| `full-document-view` | `acquireFullDocumentViewLease()` | Held by default live pagination or host capabilities requiring full-document DOM |
| `idle-prefetch-near` | `RootIdlePrefetchController` | Handed off to viewport ownership on scroll, or released on interaction pause |

**Stable-window fast path**: Plain scroll events call `schedule(false)` without bumping `reconcileInvalidationRevision`. After the `O(log N)` viewport range lookup, if the projection revision, `RenderedSegment`s, visible placement IDs, and mounted/retained sets match `RootVirtualizationWindow`, reconciliation exits early without touching Angular components, `ResizeObserver`, spacers, or `viewChange$`.

### 4. Selection, CJK IME & Programmatic Navigation

- **Huge selections without mounting the middle**: Cross-document selections keep only their two endpoint roots mounted for native Range anchoring. Copy, `getSelectedText()`, block formatting, and `.selected`/`.focused` repainting all read `BlockModelGraph` directly.
- **IME safety**: During active native composition, `DocVM` defers sparse-root DOM reordering and flushes cleanly in `settleCompositionView()` on `compositionend`.
- **Mode-independent `doc.navigateToBlock(blockId)`**: Hosts always call `doc.navigateToBlock(blockId)` regardless of virtualization state. When virtualized, `RootBlockNavigationController` pins the target root, jumps to its projected offset, mounts the target (and its floating object if inside `placement-layout`), and performs up to 8 RAF center corrections without altering selection or focus.

### 5. Per-Object Floating Layer Virtualization (`placement-layout`)

Direct children of a root `placement-layout` layer occupy arbitrary vertical coordinates and therefore bypass linear flow windowing via `AbsolutePlacementVisibilityIndex`:

- **Model-only interval tree**: Builds a balanced `BandTree` from each object's `position.y`, resolved width/height, and rotated bounding box—requiring zero DOM reads on scroll.
- **Fixed-size objects**: Mount individually within `viewport ± 1 viewport` overscan and destroy immediately when offscreen (no unbounded second LRU cache).
- **Auto-fit text objects**: Text boxes and word art with `textAutoFit: 'resize-shape'` (and any `object-group` containing an auto-fit member) remain resident from initialization so natural-size auto-fit measurements stay authoritative; hidden revision objects are excluded.

### 6. Opt-In Idle Speculative Prefetch (`idlePrefetch: true`)

When enabled, `RootIdlePrefetchController` schedules work via `IdlePrefetchScheduler` (`150ms` quiet delay + `requestIdleCallback` capped to `4ms` slices, with a cancellable timer fallback) across two lanes:

1. **Near lane**: Warms eligible roots within one projected viewport ahead in the latest scroll direction, seamlessly transferring ownership when the user scrolls into them (`hits`).
2. **Sweep lane**: Scans remaining unmeasured eligible roots outward by nearest projected pixel distance using transient leases, records their real DOM measurements, and immediately destroys unowned sweep views so they never displace `retainedViewLimit` entries.

**Safety budgets & guards**:

- **Strict allowlist**: Only direct-root, childless, plain-string editable blocks (no inline embeds, not `keep-alive`) whose Schema declares `speculativeMount: 'safe'` qualify. The six audited built-ins are `paragraph`, `ordered`, `bullet`, `todo`, `blockquote`, and `caption`. Tables, media, iframes, and containers are excluded and should use `estimateHeight()`.
- **Budgets & circuit breakers**: At most 1 root started per slice; at most **32 roots** or **100ms** cumulative mount time per quiet episode; any flavour exceeding **8ms** on a single mount is added to `deniedFlavours` for the session; **3 consecutive failures** disable only idle prefetch for that document.
- **Immediate yielding**: Scroll, keyboard/input, IME composition, pointer/drag gestures, block navigation, tab visibility/blur, and active font loading pause prefetch immediately. Content, structure, width, pagination, theme, view-scale, font, or `layoutMetrics` changes advance the measurement epoch and discard stale results.

---

## Pagination Coordination & Graceful Degradation

### 1. Default Pagination vs. Sparse Pagination (`experimentalSparseView`)

- **Default live pagination**: `PaginationPlugin` acquires an exact `full-document-view` lease so live page sheets reflect 100% measured geometry.
- **Experimental sparse pagination**: `PaginationPlugin({ experimentalSparseView: true })` (when root virtualization is enabled) registers an exclusive `VerticalLayoutProjection` on `RootVirtualizationManager`:
  - Captures an ID-based scroll anchor in the outgoing coordinate system and restores it in the incoming coordinate system;
  - Disconnects continuous `HeightObserver` while active so page gaps never contaminate `HeightMap`;
  - Keeps scroll/projection queries at `O(log N)` and mounted root counts under ten even across 1,000-block documents;
  - Print and PDF export never reuse a sparse layout whose `exact` flag is `false`—they always fall back to complete readonly reflow.

### 2. Failure-Budget Fallback & Diagnostics

- **Custom projection fallback**: **3 consecutive** custom projection validation errors (`MAX_CUSTOM_PROJECTION_FAILURES = 3`) safely deactivate the custom projection and return to continuous virtualization rather than forcing full mount.
- **Full-mount fallback**: **3 consecutive** reconciliation errors (`MAX_RECONCILE_FAILURES = 3`) activate `fullMountFallback`—clearing spacers, disconnecting `HeightObserver`, pausing idle prefetch, mounting all root children, and notifying the host via `doc.messageService.warn(...)`.
- **Programmatic view leases**: Features that genuinely need offscreen DOM can call `doc.virtualization.acquireBlockViewLease(blockIds)` or `doc.virtualization.acquireFullDocumentViewLease()` and invoke the returned idempotent release callback once done.
- **Bounded diagnostics**: Tooling and tests can call `doc.virtualization.captureIdlePrefetchDiagnostics()` to inspect bounded counters, a ring-buffered trace, and a read-only `virtualDocument` snapshot exposing every root block's `heightState` (`estimated` | `measured` | `stale`) and `viewState` (`unmounted` | `retained` | `mounted` | `near` | `sweep` | `viewport`).
