import {queryDefaultLinkPreview} from "@ccc/blockcraft/snapshot-viewer/specs";
import {SnapshotEnhancementTask, SnapshotViewerOptions} from "../types";

export function createBookmarkEnhancementTask(
  options: SnapshotViewerOptions,
  url: string,
  target: Element,
  key: string,
  apply: (value: Record<string, unknown>) => void
): SnapshotEnhancementTask<Record<string, unknown>> | null {
  const load = options.enhancers?.bookmark?.load ?? ((nextUrl: string, signal: AbortSignal) => {
    return queryDefaultLinkPreview(nextUrl, signal) as Promise<Record<string, unknown>> | Record<string, unknown>;
  })
  if (!load) {
    return null
  }

  return {
    key,
    target,
    policy: "eager",
    load: (signal) => load(url, signal) as Promise<Record<string, unknown>> | Record<string, unknown>,
    apply,
  }
}
