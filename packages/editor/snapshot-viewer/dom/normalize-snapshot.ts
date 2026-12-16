import {BlockNodeType, type BlockSnapshot} from "@ccc/blockcraft/framework/model";
import {NormalizedSnapshot, SnapshotViewerOptions} from "../types";

const DEFAULT_ROOT_ID = "snapshot-root"

export function normalizeSnapshot(
  snapshot: BlockSnapshot | BlockSnapshot[],
  options: SnapshotViewerOptions = {}
): NormalizedSnapshot {
  if (Array.isArray(snapshot)) {
    return {
      root: {
        id: options.rootId ?? DEFAULT_ROOT_ID,
        flavour: "root",
        nodeType: BlockNodeType.root,
        meta: {},
        props: {},
        children: snapshot
      }
    }
  }

  return {
    root: snapshot
  }
}
