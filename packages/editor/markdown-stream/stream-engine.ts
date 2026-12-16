import {BlockNodeType, type BlockSnapshot} from "@ccc/blockcraft/framework/model";
import {SnapshotRenderEngine} from "@ccc/blockcraft/snapshot-viewer";
import {MarkdownStreamSession} from "./stream-session";
import {MarkdownStreamSnapshotParser} from "./stream-parser";
import {MarkdownStreamViewer, MarkdownStreamViewerOptions} from "./types";

const FRAME_BUDGET_MS = 10
const MAX_PASSES_PER_FLUSH = 2
const ADAPTIVE_BACKOFF_THRESHOLD_MS = 12
const MAX_BACKOFF_MS = 80
const STREAM_CODE_HIGHLIGHT_DEBOUNCE_MS = 200
const STREAM_MERMAID_THROTTLE_MS = 300

export class SnapshotViewerStreamEngine implements MarkdownStreamViewer {
  private readonly session = new MarkdownStreamSession()
  private readonly parser: MarkdownStreamSnapshotParser
  private readonly renderer: SnapshotRenderEngine
  private readonly container: HTMLElement
  private readonly onError?: (error: unknown) => void
  private flushChain: Promise<void> = Promise.resolve()
  private rendered = false
  private renderedVersion: number | null = null
  private rerenderRequested = false
  private scheduledFlush: Promise<void> | null = null
  private scheduledFrameId: number | null = null
  private scheduledTimerId: ReturnType<typeof setTimeout> | null = null
  private scheduledKick: (() => void) | null = null
  private lastFlushCostMs = 0
  private destroyed = false

  constructor(options: MarkdownStreamViewerOptions = {}) {
    this.container = options.container ?? document.createElement("div")
    this.renderer = new SnapshotRenderEngine(options.viewerOptions ?? {}, {
      streamingEnhancementPolicy: {
        codeHighlightDebounceMs: STREAM_CODE_HIGHLIGHT_DEBOUNCE_MS,
        mermaidThrottleMs: STREAM_MERMAID_THROTTLE_MS,
      },
    })
    this.parser = new MarkdownStreamSnapshotParser(options)
    this.onError = options.onError
  }

  append(chunk: string): void {
    if (this.destroyed) {
      return
    }
    if (!this.session.append(chunk)) {
      return
    }
    this.rerenderRequested = true
    this.scheduleFlush()
  }

  replace(markdown: string): void {
    if (this.destroyed) {
      return
    }
    if (!this.session.replace(markdown)) {
      return
    }
    this.rerenderRequested = true
    this.scheduleFlush()
  }

  finish(): void {
    if (this.destroyed) {
      return
    }
    this.session.finish()
    if (this.scheduledTimerId !== null) {
      clearTimeout(this.scheduledTimerId)
      this.scheduledTimerId = null
      const kick = this.scheduledKick
      this.scheduledKick = null
      kick?.()
      return
    }
    if (this.rerenderRequested || this.renderedVersion !== this.currentVersion()) {
      this.scheduleFlush()
    } else {
      this.renderer.flushPendingEnhancements()
    }
  }

  destroy(): void {
    this.destroyed = true
    if (this.scheduledTimerId !== null) {
      clearTimeout(this.scheduledTimerId)
      this.scheduledTimerId = null
    }
    this.scheduledKick = null
    if (this.scheduledFrameId !== null) {
      cancelAnimationFrame(this.scheduledFrameId)
      this.scheduledFrameId = null
    }
    this.scheduledFlush = null
    this.renderer.destroy()
    this.parser.reset()
    this.session.destroy()
    this.renderedVersion = null
    this.lastFlushCostMs = 0
  }

  private currentVersion(): number {
    return this.session.getVersion()
  }

  private scheduleFlush(): Promise<void> {
    if (this.destroyed) {
      return Promise.resolve()
    }
    if (this.scheduledFlush) {
      return this.scheduledFlush
    }
    this.scheduledFlush = new Promise<void>((resolve) => {
      const runner = () => {
        this.scheduledFrameId = null
        this.scheduledTimerId = null
        this.scheduledKick = null
        this.flush()
          .catch(error => this.reportError(error))
          .finally(() => {
            this.scheduledFlush = null
            resolve()
            if (this.rerenderRequested && !this.destroyed) {
              this.scheduleFlush()
            }
          })
      }

      const scheduleFrame = () => {
        if (this.destroyed) {
          this.scheduledFlush = null
          resolve()
          return
        }
        if (typeof requestAnimationFrame === "function") {
          this.scheduledFrameId = requestAnimationFrame(runner)
        } else {
          runner()
        }
      }

      const backoffMs =
        !this.session.isFinalized() && this.lastFlushCostMs >= ADAPTIVE_BACKOFF_THRESHOLD_MS
          ? Math.min(MAX_BACKOFF_MS, Math.round(this.lastFlushCostMs * 1.5))
          : 0

      if (backoffMs > 0) {
        this.scheduledKick = scheduleFrame
        this.scheduledTimerId = setTimeout(() => {
          this.scheduledTimerId = null
          this.scheduledKick = null
          scheduleFrame()
        }, backoffMs)
      } else {
        scheduleFrame()
      }
    })
    return this.scheduledFlush
  }

  private flush(): Promise<void> {
    if (this.destroyed) {
      return this.flushChain
    }
    const requestedVersion = this.currentVersion()
    if (this.renderedVersion === requestedVersion && !this.rerenderRequested) {
      if (this.session.isFinalized()) {
        this.renderer.flushPendingEnhancements()
      }
      return this.flushChain
    }
    this.rerenderRequested = true
    this.flushChain = this.flushChain.catch(() => undefined).then(async () => {
      const flushStartedAt = nowMs()
      let passes = 0

      while (this.rerenderRequested && !this.destroyed) {
        this.rerenderRequested = false
        const passStartedAt = nowMs()
        const markdown = this.session.getText()
        const processedVersion = this.currentVersion()
        const {blocks} = await this.parser.parse({markdown})
        if (this.destroyed) {
          return
        }

        const wasRendered = this.rendered
        const isNewerThanRendered =
          this.renderedVersion === null || processedVersion > this.renderedVersion
        if (isNewerThanRendered) {
          this.render(blocks)
          this.renderedVersion = processedVersion
        }

        const passCostMs = nowMs() - passStartedAt
        // Do not let a one-time initial full-document mount penalize subsequent
        // lightweight incremental appends with adaptive backoff.
        this.lastFlushCostMs = wasRendered ? passCostMs : 0
        passes += 1

        if (this.currentVersion() !== processedVersion) {
          this.rerenderRequested = true
          // Yield back to the browser paint loop once the frame budget is spent
          // or after one follow-up catch-up pass, preventing parse-discard livelock.
          if (passes >= MAX_PASSES_PER_FLUSH || nowMs() - flushStartedAt >= FRAME_BUDGET_MS) {
            break
          }
        }
      }

      if (this.session.isFinalized() && !this.rerenderRequested && !this.destroyed) {
        this.renderer.flushPendingEnhancements()
      }
    })
    return this.flushChain
  }

  private reportError(error: unknown): void {
    if (this.onError) {
      try {
        this.onError(error)
        return
      } catch (callbackError) {
        console.error("[BlockCraft Markdown Stream] onError callback failed", callbackError)
      }
    }
    console.error("[BlockCraft Markdown Stream] render failed", error)
  }

  private render(blocks: BlockSnapshot[]) {
    const root = createRootSnapshot(blocks)

    if (!this.rendered) {
      this.renderer.render(this.container, root)
      this.rendered = true
      return
    }

    this.renderer.update(root)
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now()
}

function createRootSnapshot(children: BlockSnapshot[]): BlockSnapshot {
  return {
    id: "markdown-stream-root",
    flavour: "root",
    nodeType: BlockNodeType.root,
    props: {},
    meta: {},
    children,
  }
}
