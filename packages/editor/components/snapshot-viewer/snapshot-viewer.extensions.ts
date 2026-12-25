import {InjectionToken, type Provider} from "@angular/core";
import type { CsIconRegistry } from "@cses/ui/icon";
import type {BlockSnapshot} from "@ccc/blockcraft/framework/model";
import type {SnapshotBlockRenderer, SnapshotViewerOptions} from "@ccc/blockcraft/snapshot-viewer";

/** Block flavours backed by BlockCraft's optional Angular dynamic material cards. */
export const BLOCKCRAFT_MATERIAL_FLAVOURS = [
  "date-card",
  "person-card",
  "weather",
] as const;

export type SnapshotViewerExtension =
  | SnapshotViewerOptions
  | (() => SnapshotViewerOptions);

export interface SnapshotAsyncBlockRendererLoader {
  /**
   * Optional fast predicate so the loader is only triggered when matching
   * blocks appear in the rendered snapshot.
   */
  matches?: (snapshot: BlockSnapshot | BlockSnapshot[]) => boolean;
  /** Lazily loads additional block renderers (cached per loader reference). */
  load: () => Promise<SnapshotBlockRenderer[]>;
}

/**
 * Multi-provider DI token for host-level snapshot viewer extensions
 * (custom `blockRenderers`, `inlineEmbeds`, `resolveSvgIcon`, `enhancers`, etc.).
 * Later providers override earlier ones; component `[options]` always takes highest precedence.
 */
export const SNAPSHOT_VIEWER_EXTENSIONS = new InjectionToken<ReadonlyArray<SnapshotViewerExtension>>(
  "BC_SNAPSHOT_VIEWER_EXTENSIONS",
);

/**
 * Multi-provider DI token for lazily loaded snapshot block renderers
 * (such as BlockCraft dynamic material cards or heavy host-specific blocks).
 */
export const SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS = new InjectionToken<
  ReadonlyArray<SnapshotAsyncBlockRendererLoader>
>("BC_SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS");

export function provideSnapshotViewerExtensions(extension: SnapshotViewerExtension): Provider {
  return {
    provide: SNAPSHOT_VIEWER_EXTENSIONS,
    useValue: extension,
    multi: true,
  };
}

export function provideSnapshotViewerAsyncBlockRenderers(
  loader: SnapshotAsyncBlockRendererLoader,
): Provider {
  return {
    provide: SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS,
    useValue: loader,
    multi: true,
  };
}

export function snapshotContainsFlavour(
  snapshot: BlockSnapshot | BlockSnapshot[] | null | undefined,
  flavours: Iterable<string>,
): boolean {
  if (!snapshot) {
    return false;
  }
  const target = flavours instanceof Set ? flavours : new Set(flavours);
  if (target.size === 0) {
    return false;
  }
  const stack: unknown[] = Array.isArray(snapshot) ? [...snapshot] : [snapshot];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== "object") {
      continue;
    }
    const record = current as {flavour?: unknown; children?: unknown};
    if (typeof record.flavour === "string" && target.has(record.flavour)) {
      return true;
    }
    if (Array.isArray(record.children)) {
      for (const child of record.children) {
        if (child && typeof child === "object" && "flavour" in child) {
          stack.push(child);
        }
      }
    }
  }
  return false;
}

/**
 * Merges multiple `SnapshotViewerOptions` in ascending priority order
 * (later arguments override earlier ones).
 *
 * - Scalar options: later defined values win.
 * - `inlineEmbeds` / `enhancers`: merged by key, later overrides earlier.
 * - `blockRenderers`: later renderers are prepended ahead of earlier ones
 *   because `SnapshotRenderEngine` picks the first matching renderer.
 */
export function mergeSnapshotViewerOptions(
  ...optionsList: ReadonlyArray<SnapshotViewerOptions | null | undefined>
): SnapshotViewerOptions {
  const merged: SnapshotViewerOptions = {};
  let blockRenderers: SnapshotBlockRenderer[] | undefined;
  let inlineEmbeds: NonNullable<SnapshotViewerOptions["inlineEmbeds"]> | undefined;
  let enhancers: NonNullable<SnapshotViewerOptions["enhancers"]> | undefined;

  for (const item of optionsList) {
    if (!item) {
      continue;
    }
    if (item.animations !== undefined) merged.animations = item.animations;
    if (item.rootId !== undefined) merged.rootId = item.rootId;
    if (item.baseUrl !== undefined) merged.baseUrl = item.baseUrl;
    if (item.resourcePolicy !== undefined) merged.resourcePolicy = item.resourcePolicy;
    if (item.resolveSvgIcon !== undefined) merged.resolveSvgIcon = item.resolveSvgIcon;

    if (item.blockRenderers?.length) {
      blockRenderers = blockRenderers
        ? [...item.blockRenderers, ...blockRenderers]
        : [...item.blockRenderers];
    }
    if (item.inlineEmbeds) {
      inlineEmbeds = inlineEmbeds
        ? {...inlineEmbeds, ...item.inlineEmbeds}
        : {...item.inlineEmbeds};
    }
    if (item.enhancers) {
      enhancers = enhancers
        ? {...enhancers, ...item.enhancers}
        : {...item.enhancers};
    }
  }

  if (blockRenderers) merged.blockRenderers = blockRenderers;
  if (inlineEmbeds) merged.inlineEmbeds = inlineEmbeds;
  if (enhancers) merged.enhancers = enhancers;
  return merged;
}

export function resolveDomSymbolSvgIcon(
  name: string,
  ownerDocument?: Document | null,
): SVGElement | null {
  const doc = ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!name || !doc) {
    return null;
  }
  const symbol = doc.getElementById(name);
  if (!symbol || symbol.tagName.toLowerCase() !== "symbol") {
    return null;
  }
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const viewBox = symbol.getAttribute("viewBox");
  if (viewBox) {
    svg.setAttribute("viewBox", viewBox);
  }
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("focusable", "false");
  for (const child of Array.from(symbol.childNodes)) {
    svg.appendChild(child.cloneNode(true));
  }
  return svg;
}

export async function resolveSnapshotSvgIcon(
  name: string,
  iconRegistry: CsIconRegistry | null | undefined,
  ownerDocument?: Document | null,
): Promise<SVGElement | null> {
  if (!name) {
    return null;
  }
  try {
    const registered = iconRegistry?.resolveNamespaced(name);
    if (registered) {
      return new DOMParser().parseFromString(registered, "image/svg+xml").querySelector("svg");
    }
    if (iconRegistry?.isBuiltIn(name)) {
      const svg = await iconRegistry.resolveBuiltIn(name);
      return svg ? new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("svg") : null;
    }
    return resolveDomSymbolSvgIcon(name, ownerDocument);
  } catch {
    return null;
  }
}

export function createSnapshotSvgIconResolver(
  iconRegistry: CsIconRegistry | null | undefined,
  ownerDocument?: Document | null,
): (name: string) => Promise<SVGElement | null> {
  return (name: string) => resolveSnapshotSvgIcon(name, iconRegistry, ownerDocument);
}

interface AsyncLoaderCacheEntry {
  promise: Promise<SnapshotBlockRenderer[]>;
  resolved?: SnapshotBlockRenderer[];
}

const asyncLoaderCache = new WeakMap<SnapshotAsyncBlockRendererLoader, AsyncLoaderCacheEntry>();

export interface ResolvedAsyncSnapshotBlockRenderers {
  /** Renderers already cached and ready synchronously on this render pass. */
  immediate: SnapshotBlockRenderer[];
  /** Non-null when at least one matching loader is still in flight. */
  pending: Promise<SnapshotBlockRenderer[]> | null;
}

export function resolveAsyncSnapshotBlockRenderers(
  loaders: ReadonlyArray<SnapshotAsyncBlockRendererLoader> | null | undefined,
  snapshot: BlockSnapshot | BlockSnapshot[],
): ResolvedAsyncSnapshotBlockRenderers {
  if (!loaders?.length) {
    return {immediate: [], pending: null};
  }

  const matching = loaders.filter(loader => !loader.matches || loader.matches(snapshot));
  if (matching.length === 0) {
    return {immediate: [], pending: null};
  }

  const immediate: SnapshotBlockRenderer[] = [];
  const pendingPromises: Promise<SnapshotBlockRenderer[]>[] = [];

  for (const loader of matching) {
    let entry = asyncLoaderCache.get(loader);
    if (!entry) {
      const created: AsyncLoaderCacheEntry = {
        promise: Promise.resolve()
          .then(() => loader.load())
          .then(renderers => {
            const normalized = Array.isArray(renderers) ? renderers : [];
            created.resolved = normalized;
            return normalized;
          })
          .catch(() => {
            if (asyncLoaderCache.get(loader) === created) {
              asyncLoaderCache.delete(loader);
            }
            return [];
          }),
      };
      asyncLoaderCache.set(loader, created);
      entry = created;
    }

    if (entry.resolved) {
      immediate.push(...entry.resolved);
    } else {
      pendingPromises.push(entry.promise);
    }
  }

  if (pendingPromises.length === 0) {
    return {immediate, pending: null};
  }

  const pending = Promise.all(matching.map(loader => {
    const entry = asyncLoaderCache.get(loader);
    return entry?.resolved ? Promise.resolve(entry.resolved) : (entry?.promise ?? Promise.resolve([]));
  })).then(lists => lists.flat());

  return {immediate, pending};
}
