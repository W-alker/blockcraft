# Real-Time Collaboration, Uploads & Revisions

BlockCraft treats **Yjs CRDT** as the single source of truth. Local mutations and remote collaborative updates flow through the exact same rendering pipeline.

## Yjs Document Data Model

Each block in the flat `blocks` `Y.Map` stores:

- `props`: `Y.Map` bridged to component properties via `proxyMap`
- `meta`: `Y.Map` (locks, timestamps, instance metadata)
- `children`: `Y.Array<string>` of child block IDs (for `root` / `block`), or `Y.Text` storing Quill-compatible inline Delta (for `editable`)

All cursor and range references that must survive concurrent edits (IME composition, `@mention` anchors, track changes) use `Y.RelativePosition` rather than raw integer indices.

## Connecting a Collaboration Provider

```typescript
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { BlockCraftAwareness } from '@ccc/blockcraft/editor/awa';

const yDoc = new Y.Doc();
const provider = new WebsocketProvider('wss://your-collab-server', roomId, yDoc);
const awareness = new BlockCraftAwareness(doc, provider.awareness, {
  user: { id: currentUser.id, name: currentUser.name, color: '#4857E2' },
});
```

## Document-Level Media Uploads (`DocUploadManager`)

Media blocks (`image`, `attachment`, `video`, `audio`) delegate upload scheduling, previews, retries, and collaborative upload indicators to `doc.uploads`:

- **Zero `blob:` Pollution in Yjs**: Local preview URLs are stripped before entering Yjs and managed strictly inside `doc.uploads.observeBlock(blockId)`.
- **Heartbeat-Based Peer Liveness**: `BlockCraftAwareness` binds `doc.uploads.attachAwareness(...)`, emitting monotonic heartbeats (default 5s) with local receiver stale detection (default 15s) to reliably distinguish active peer uploads from interrupted sessions.
- **Safe Write-Back & Abort**: Deleting a block locally or remotely immediately aborts its upload (`AbortSignal`). Write-back verifies block reachability, non-readonly state, and CAS URL integrity.

## Readonly Locks, Mutation Policies & Revisions

- **`BlockReadonlyManager`**: Owner-aware, inherited write protection derived from `meta.lock` directly over `BlockModelGraph` (works even when blocks are unmounted by virtualization).
- **`BlockMutationPolicyManager`**: Optional host guard for structural, metadata, and Undo/Redo operations.
- **`DocumentRevisionManager` (`doc.revisions`)**: Non-destructive track-changes proposals with grouped accept/reject transactions and full Undo integration — also powering `@ccc/blockcraft-agent` diff reviews.
- **`DocumentCompositionSession`**: Composes a shared collaborative `Y.Doc` with host-supplied independent region JSON inside an isolated `editorDoc` without leaking private region data to the network provider.
